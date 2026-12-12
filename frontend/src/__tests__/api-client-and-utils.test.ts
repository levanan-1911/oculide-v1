import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  getAuthToken,
  getAuthHeaders,
  fetchWithAuth,
  isTokenExpiringSoon,
  ensureValidAccessToken,
} from '@/services/apiClient';
import { getWebSocketBaseUrl, buildRoomWebSocketUrl } from '@/utils/websocket';

describe('apiClient utilities', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('returns null when no auth token is stored', () => {
    expect(getAuthToken()).toBeNull();
  });

  it('returns stored JWT token and attaches Bearer header', () => {
    localStorage.setItem('oculide_token', 'test-jwt-123');
    expect(getAuthToken()).toBe('test-jwt-123');

    const headers = getAuthHeaders({ 'X-Custom': 'yes' }) as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers['Authorization']).toBe('Bearer test-jwt-123');
    expect(headers['X-Custom']).toBe('yes');
  });

  it('fetchWithAuth parses JSON response on 200 OK', async () => {
    localStorage.setItem('oculide_token', 'valid-token');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, count: 3 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const data = await fetchWithAuth('/api/v1/health');
    expect(data).toEqual({ ok: true, count: 3 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fetchWithAuth handles 204 No Content cleanly', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(null, { status: 204 })
    );

    const data = await fetchWithAuth('/api/v1/rooms/1', { method: 'DELETE' });
    expect(data).toEqual({});
  });

  it('fetchWithAuth refreshes access token on 401 and retries request', async () => {
    localStorage.setItem('oculide_token', 'expired-token');
    localStorage.setItem('oculide_refresh_token', 'refresh-token-abc');

    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: 'Unauthorized' }), { status: 401 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'fresh-token-xyz' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ user_id: 10, role: 'student' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

    const data = await fetchWithAuth('/api/v1/auth/me');
    expect(data).toEqual({ user_id: 10, role: 'student' });
    expect(localStorage.getItem('oculide_token')).toBe('fresh-token-xyz');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('fetchWithAuth throws backend error detail on 400 response', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: 'Phòng thi đã đóng' }), { status: 400 })
    );

    await expect(fetchWithAuth('/api/v1/submissions')).rejects.toThrow('Phòng thi đã đóng');
  });

  it('fetchWithAuth uses server message on 429 and attaches retryAfter', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          message: 'Bạn đang thao tác quá nhanh. Vui lòng đợi 12 giây rồi thử lại.',
          retry_after_seconds: 12,
        }),
        { status: 429, headers: { 'Retry-After': '12' } }
      )
    );

    let caught: any;
    try {
      await fetchWithAuth('/api/v1/violations/verify-face', { method: 'POST' });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught.message).toBe('Bạn đang thao tác quá nhanh. Vui lòng đợi 12 giây rồi thử lại.');
    expect(caught.status).toBe(429);
    expect(caught.retryAfter).toBe(12);
  });

  it('fetchWithAuth falls back on 429 using Retry-After without false login wording', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: 'Too Many Requests' }), {
        status: 429,
        headers: { 'Retry-After': '18' },
      })
    );

    let caught: any;
    try {
      await fetchWithAuth('/api/v1/violations/verify-face', { method: 'POST' });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught.message).toContain('18 giây');
    expect(caught.message).not.toContain('thử đăng nhập quá nhiều lần');
    expect(caught.status).toBe(429);
    expect(caught.retryAfter).toBe(18);
  });

  it('ensureValidAccessToken proactively refreshes when token expires within buffer', async () => {
    const createJwt = (offsetSec: number) => {
      const h = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
      const p = btoa(JSON.stringify({ user_id: 1, exp: Math.floor(Date.now() / 1000) + offsetSec }));
      return `${h}.${p}.sig`;
    };
    const expiringJwt = createJwt(30); // 30s < 60s buffer
    const freshJwt = createJwt(2700);
    localStorage.setItem('oculide_token', expiringJwt);
    localStorage.setItem('oculide_refresh_token', 'rt-ensure');

    expect(isTokenExpiringSoon(expiringJwt, 60_000)).toBe(true);
    expect(isTokenExpiringSoon(freshJwt, 60_000)).toBe(false);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ access_token: freshJwt, refresh_token: 'rt-ensure-2' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const token = await ensureValidAccessToken(60_000);
    expect(token).toBe(freshJwt);
    expect(localStorage.getItem('oculide_token')).toBe(freshJwt);
  });
});

describe('WebSocket URL utilities', () => {
  it('builds room WebSocket URL with encoded JWT token', () => {
    const url = buildRoomWebSocketUrl(42, 'proctor_7', 'abc+def/123=');
    const base = getWebSocketBaseUrl();
    expect(url).toBe(`${base}/ws/42/proctor_7?token=abc%2Bdef%2F123%3D`);
  });
});

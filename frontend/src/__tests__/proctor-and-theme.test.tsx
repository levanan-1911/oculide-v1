import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ProctoringClient, captureAndCompressFrame } from '@/utils/proctorClient';
import ThemeToggleFloating from '@/components/ThemeToggleFloating';

describe('ProctoringClient & Camera Frame Compression', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('captureAndCompressFrame returns null when videoWidth is 0 or element missing', () => {
    expect(captureAndCompressFrame(null as unknown as HTMLVideoElement)).toBeNull();
    const emptyVideo = { videoWidth: 0, videoHeight: 0 } as HTMLVideoElement;
    expect(captureAndCompressFrame(emptyVideo)).toBeNull();
  });

  it('captureAndCompressFrame preserves aspect ratio and outputs JPEG data URL', () => {
    const drawImage = vi.fn();
    const toDataURL = vi.fn().mockReturnValue('data:image/jpeg;base64,fake');
    const getContext = vi.fn().mockReturnValue({ drawImage });

    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext,
          toDataURL,
        } as unknown as HTMLCanvasElement;
      }
      return origCreate(tag);
    });

    const video = { videoWidth: 1280, videoHeight: 720 } as HTMLVideoElement;
    const out = captureAndCompressFrame(video, 640, 0.7);
    expect(out).toBe('data:image/jpeg;base64,fake');
    expect(drawImage).toHaveBeenCalledWith(video, 0, 0, 640, 360);
    expect(toDataURL).toHaveBeenCalledWith('image/jpeg', 0.7);
  });

  it('setCameraActive sends camera_off only on true->false transition when camera is required', () => {
    const fillRect = vi.fn();
    const toDataURL = vi.fn().mockReturnValue('data:image/jpeg;base64,black');
    const getContext = vi.fn().mockReturnValue({ fillStyle: '', fillRect });
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') {
        return { width: 0, height: 0, getContext, toDataURL } as unknown as HTMLCanvasElement;
      }
      return origCreate(tag);
    });

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ status: 'queued' }), { status: 200 })
    );

    const client = new ProctoringClient(101, 'http://localhost:8000', 'jwt-stu');
    client.start({ videoWidth: 640, videoHeight: 480 } as HTMLVideoElement);

    client.setCameraActive(false, true);
    client.setCameraActive(false, true); // repeated false must not spam

    const cameraOffCalls = fetchMock.mock.calls.filter((c) =>
      String(c[1]?.body || '').includes('camera_off')
    );
    expect(cameraOffCalls.length).toBe(1);

    // LAB optional camera (isCameraRequired=false) does not emit camera_off
    client.setCameraActive(true, false);
    client.setCameraActive(false, false);
    const cameraOffCallsAfter = fetchMock.mock.calls.filter((c) =>
      String(c[1]?.body || '').includes('camera_off')
    );
    expect(cameraOffCallsAfter.length).toBe(1);

    client.stop();
  });

  it('reportCodeChange emits IDE telemetry on sudden code burst with low keystrokes and respects cooldown', () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ status: 'ok' }), { status: 200 })
    );
    const client = new ProctoringClient(55, 'http://localhost:8000', 'jwt-stu');
    client.start({ videoWidth: 640, videoHeight: 480 } as HTMLVideoElement);

    // 1. Sudden +180 chars with 0 keystrokes -> triggers /submissions/ide-telemetry
    client.reportCodeChange(180);
    const telemetryCalls = fetchMock.mock.calls.filter((c) =>
      String(c[0]).includes('/api/v1/submissions/ide-telemetry')
    );
    expect(telemetryCalls.length).toBe(1);

    // 2. Immediate second burst within 30s cooldown is throttled
    client.reportCodeChange(380);
    const telemetryCallsAfter = fetchMock.mock.calls.filter((c) =>
      String(c[0]).includes('/api/v1/submissions/ide-telemetry')
    );
    expect(telemetryCallsAfter.length).toBe(1);

    client.stop();
  });

  it('prefers latest localStorage token and refreshes on 401 when reporting violations', async () => {
    vi.useRealTimers();
    const fillRect = vi.fn();
    const toDataURL = vi.fn().mockReturnValue('data:image/jpeg;base64,black');
    const getContext = vi.fn().mockReturnValue({ fillStyle: '', fillRect });
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') {
        return { width: 0, height: 0, getContext, toDataURL } as unknown as HTMLCanvasElement;
      }
      return origCreate(tag);
    });

    localStorage.setItem('oculide_token', 'newer-token-in-storage');
    localStorage.setItem('oculide_refresh_token', 'refresh-proctor');

    let analyzeAttempts = 0;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const authHeader = (init?.headers as Record<string, string>)?.Authorization || '';
      if (url.includes('/api/v1/violations/analyze')) {
        analyzeAttempts += 1;
        if (analyzeAttempts === 1) {
          expect(authHeader).toBe('Bearer newer-token-in-storage');
          return new Response(JSON.stringify({ detail: 'Token expired' }), { status: 401 });
        }
        expect(authHeader).toBe('Bearer refreshed-proctor-jwt');
        return new Response(JSON.stringify({ status: 'ok', alert: false }), { status: 200 });
      }
      if (url.includes('/api/v1/auth/refresh')) {
        return new Response(
          JSON.stringify({ access_token: 'refreshed-proctor-jwt', refresh_token: 'refresh-proctor-2' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200 });
    });

    const client = new ProctoringClient(88, 'http://localhost:8000', 'initial-stale-jwt');
    client.start({ videoWidth: 640, videoHeight: 480 } as HTMLVideoElement);
    client.setCameraActive(false, true);

    await waitFor(() => {
      expect(analyzeAttempts).toBe(2);
    });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/auth/refresh'),
      expect.anything()
    );
    expect(localStorage.getItem('oculide_token')).toBe('refreshed-proctor-jwt');
    client.stop();
  });

  it('stop() cancels timer and prevents any further snapshots from being sent', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ status: 'queued' }), { status: 200 })
    );
    const removeSpy = vi.spyOn(window, 'removeEventListener');

    const client = new ProctoringClient(77, 'http://localhost:8000', 'jwt-stu');
    client.start({ videoWidth: 640, videoHeight: 480 } as HTMLVideoElement);
    client.stop();

    await vi.advanceTimersByTimeAsync(10000);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(removeSpy).toHaveBeenCalledWith('keydown', expect.any(Function));
  });
});

describe('ThemeToggleFloating Light Mode Default & Persistence', () => {
  beforeEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    document.documentElement.classList.remove('dark');
    document.documentElement.removeAttribute('data-theme');
  });

  it('defaults to Light Mode and persists Dark/Light toggle to localStorage', async () => {
    const user = userEvent.setup();
    render(<ThemeToggleFloating />);

    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    });
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    const btn = screen.getByRole('button', { name: /Chuyển đổi giao diện/i });
    await user.click(btn);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(localStorage.getItem('oculide_theme')).toBe('dark');

    await user.click(btn);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(localStorage.getItem('oculide_theme')).toBe('light');
  });
});

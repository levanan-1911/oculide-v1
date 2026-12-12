import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import AuthGuard from '@/components/auth/AuthGuard';

function createFakeJwt(expOffsetSeconds: number): string {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = btoa(
    JSON.stringify({
      sub: '1',
      exp: Math.floor(Date.now() / 1000) + expOffsetSeconds,
    })
  );
  return `${header}.${payload}.signature`;
}

describe('AuthGuard RBAC & session protection', () => {
  const replaceMock = vi.fn();

  beforeEach(() => {
    replaceMock.mockReset();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        ...window.location,
        pathname: '/admin/dashboard',
        replace: replaceMock,
      },
    });
    document.cookie = 'oculide_token=; path=/; max-age=0';
    document.cookie = 'oculide_role=; path=/; max-age=0';
    localStorage.clear();
  });

  it('redirects unauthenticated users to /login', () => {
    render(
      <AuthGuard allowedRoles={['admin']}>
        <div>Admin Secret Panel</div>
      </AuthGuard>
    );

    expect(screen.queryByText('Admin Secret Panel')).not.toBeInTheDocument();
    expect(replaceMock).toHaveBeenCalledWith(expect.stringContaining('/login'));
  });

  it('redirects when JWT token is expired', () => {
    const expiredJwt = createFakeJwt(-60);
    localStorage.setItem('oculide_token', expiredJwt);
    localStorage.setItem('oculide_user', JSON.stringify({ user_id: 1, role: 'admin' }));
    document.cookie = `oculide_token=${expiredJwt}; path=/`;

    render(
      <AuthGuard allowedRoles={['admin']}>
        <div>Admin Secret Panel</div>
      </AuthGuard>
    );

    expect(screen.queryByText('Admin Secret Panel')).not.toBeInTheDocument();
    expect(replaceMock).toHaveBeenCalledWith(expect.stringContaining('/login'));
  });

  it('redirects with idle_timeout when inactive over 30 minutes', () => {
    const validJwt = createFakeJwt(3600);
    localStorage.setItem('oculide_token', validJwt);
    localStorage.setItem('oculide_user', JSON.stringify({ user_id: 1, role: 'admin' }));
    localStorage.setItem('oculide_last_activity', String(Date.now() - 31 * 60 * 1000));
    document.cookie = `oculide_token=${validJwt}; path=/`;

    render(
      <AuthGuard allowedRoles={['admin']}>
        <div>Admin Secret Panel</div>
      </AuthGuard>
    );

    expect(replaceMock).toHaveBeenCalledWith(expect.stringContaining('reason=idle_timeout'));
  });

  it('allows authorized role and renders protected children', async () => {
    const validJwt = createFakeJwt(3600);
    localStorage.setItem('oculide_token', validJwt);
    localStorage.setItem('oculide_user', JSON.stringify({ user_id: 2, role: 'instructor' }));
    localStorage.setItem('oculide_last_activity', String(Date.now()));
    document.cookie = `oculide_token=${validJwt}; path=/`;

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ user_id: 2, role: 'instructor', full_name: 'GV Test' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    render(
      <AuthGuard allowedRoles={['instructor']}>
        <div>Instructor Protected Content</div>
      </AuthGuard>
    );

    await waitFor(() => {
      expect(screen.getByText('Instructor Protected Content')).toBeInTheDocument();
    });
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it('blocks student from accessing admin route and redirects to student dashboard', async () => {
    const validJwt = createFakeJwt(3600);
    localStorage.setItem('oculide_token', validJwt);
    localStorage.setItem('oculide_user', JSON.stringify({ user_id: 5, role: 'student' }));
    localStorage.setItem('oculide_last_activity', String(Date.now()));
    document.cookie = `oculide_token=${validJwt}; path=/`;

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ user_id: 5, role: 'student', full_name: 'SV Test' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    render(
      <AuthGuard allowedRoles={['admin']}>
        <div>Admin Only Content</div>
      </AuthGuard>
    );

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/student/dashboard');
    });
    expect(screen.queryByText('Admin Only Content')).not.toBeInTheDocument();
  });

  it('silently refreshes expired Access Token on mount when refresh token exists', async () => {
    const expiredJwt = createFakeJwt(-60);
    const refreshedJwt = createFakeJwt(3600);
    localStorage.setItem('oculide_token', expiredJwt);
    localStorage.setItem('oculide_refresh_token', 'valid-refresh-token');
    localStorage.setItem('oculide_user', JSON.stringify({ user_id: 2, role: 'instructor' }));
    localStorage.setItem('oculide_last_activity', String(Date.now()));
    // No cookie initially (e.g., deleted by edge middleware when expired)

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/v1/auth/refresh')) {
        return new Response(
          JSON.stringify({ access_token: refreshedJwt, refresh_token: 'rotated-refresh' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/auth/me')) {
        return new Response(
          JSON.stringify({ user_id: 2, role: 'instructor', full_name: 'GV Refresh' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/auth/maintenance-status')) {
        return new Response(JSON.stringify({ maintenance_mode: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200 });
    });

    render(
      <AuthGuard allowedRoles={['instructor']}>
        <div>Refreshed Protected Content</div>
      </AuthGuard>
    );

    await waitFor(() => {
      expect(screen.getByText('Refreshed Protected Content')).toBeInTheDocument();
    });
    expect(replaceMock).not.toHaveBeenCalled();
    expect(localStorage.getItem('oculide_token')).toBe(refreshedJwt);
    expect(document.cookie).toContain(`oculide_token=${refreshedJwt}`);
  });

  it('proactively refreshes Access Token in heartbeat interval when <= 5 minutes remain', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const soonExpiringJwt = createFakeJwt(180); // 3 minutes left (< 5m)
      const renewedJwt = createFakeJwt(2700);
      localStorage.setItem('oculide_token', soonExpiringJwt);
      localStorage.setItem('oculide_refresh_token', 'refresh-proactive');
      localStorage.setItem('oculide_user', JSON.stringify({ user_id: 2, role: 'instructor' }));
      localStorage.setItem('oculide_last_activity', String(Date.now()));
      document.cookie = `oculide_token=${soonExpiringJwt}; path=/`;

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('/api/v1/auth/refresh')) {
          return new Response(
            JSON.stringify({ access_token: renewedJwt, refresh_token: 'refresh-proactive-2' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/api/v1/auth/me')) {
          return new Response(
            JSON.stringify({ user_id: 2, role: 'instructor', full_name: 'GV Proactive' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/api/v1/auth/heartbeat')) {
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response(JSON.stringify({ maintenance_mode: false }), { status: 200 });
      });

      render(
        <AuthGuard allowedRoles={['instructor']}>
          <div>Proactive Protected Content</div>
        </AuthGuard>
      );

      await waitFor(() => {
        expect(screen.getByText('Proactive Protected Content')).toBeInTheDocument();
      });

      await vi.advanceTimersByTimeAsync(20500);

      await waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledWith(
          expect.stringContaining('/api/v1/auth/refresh'),
          expect.anything()
        );
      });
      expect(localStorage.getItem('oculide_token')).toBe(renewedJwt);
      expect(replaceMock).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not auto-logout on idle timeout during active exam room route', async () => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        ...window.location,
        pathname: '/student/exam-room',
        replace: replaceMock,
      },
    });
    const validJwt = createFakeJwt(3600);
    localStorage.setItem('oculide_token', validJwt);
    localStorage.setItem('oculide_user', JSON.stringify({ user_id: 9, role: 'student' }));
    localStorage.setItem('oculide_last_activity', String(Date.now() - 35 * 60 * 1000));
    document.cookie = `oculide_token=${validJwt}; path=/`;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/v1/auth/me')) {
        return new Response(JSON.stringify({ user_id: 9, role: 'student', full_name: 'SV Exam' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ maintenance_mode: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    render(
      <AuthGuard allowedRoles={['student']}>
        <div>Exam Room Active</div>
      </AuthGuard>
    );

    await waitFor(() => {
      expect(screen.getByText('Exam Room Active')).toBeInTheDocument();
    });
    expect(replaceMock).not.toHaveBeenCalled();
  });
});

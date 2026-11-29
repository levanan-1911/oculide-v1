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
});

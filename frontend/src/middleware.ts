import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

function base64UrlToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  let base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4 !== 0) {
    base64 += '=';
  }
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function parseJwtPayload(token: string): any | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const jsonStr = new TextDecoder().decode(base64UrlToUint8Array(parts[1]));
    return JSON.parse(jsonStr);
  } catch {
    return null;
  }
}

async function verifyJwtSignatureIfConfigured(token: string): Promise<boolean> {
  const secret = process.env.JWT_SECRET_KEY;
  if (!secret) {
    // Trong production bắt buộc phải cấu hình JWT_SECRET_KEY để xác minh chữ ký tại Edge Middleware
    if (process.env.NODE_ENV === 'production') {
      return false;
    }
    return true;
  }
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    const header = JSON.parse(new TextDecoder().decode(base64UrlToUint8Array(parts[0])));
    if (header?.alg !== 'HS256') return false;
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw',
      enc.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const sigBytes = base64UrlToUint8Array(parts[2]);
    return await crypto.subtle.verify('HMAC', key, sigBytes, enc.encode(`${parts[0]}.${parts[1]}`));
  } catch {
    return false;
  }
}

function isTokenExpired(payload: any): boolean {
  if (!payload || !payload.exp) return true;
  return Date.now() >= payload.exp * 1000;
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  const rawToken = request.cookies.get('oculide_token')?.value;

  const payload = rawToken ? parseJwtPayload(rawToken) : null;
  const sigOk = rawToken && payload ? await verifyJwtSignatureIfConfigured(rawToken) : false;
  const tokenValid = Boolean(
    rawToken &&
      payload &&
      sigOk &&
      payload.token_type !== 'refresh' &&
      payload.role &&
      !isTokenExpired(payload)
  );
  // Tuyệt đối không tin cậy cookie không ký oculide_role; chỉ lấy role từ JWT payload đã xác thực
  const userRole = tokenValid ? String(payload?.role || '').toLowerCase() : '';

  // 1. Nếu đã đăng nhập hợp lệ mà truy cập trang /login -> Tự động chuyển hướng về Dashboard tương ứng
  if (pathname === '/login') {
    if (tokenValid) {
      const target =
        userRole === 'admin'
          ? '/admin/dashboard'
          : userRole === 'instructor'
          ? '/instructor/dashboard'
          : '/student/dashboard';
      return NextResponse.redirect(new URL(target, request.url));
    }
    return NextResponse.next();
  }

  // 2. Chỉ bảo vệ các tuyến đường riêng tư: /admin/*, /instructor/*, /student/*, /profile
  const isProtected =
    pathname.startsWith('/admin') ||
    pathname.startsWith('/instructor') ||
    pathname.startsWith('/student') ||
    pathname === '/profile';

  if (!isProtected) {
    return NextResponse.next();
  }

  // 3. Chưa đăng nhập hoặc Token đã hết hạn -> Chặn đứng và chuyển hướng về /login
  if (!tokenValid) {
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('redirect', `${pathname}${request.nextUrl.search}`);
    const response = NextResponse.redirect(loginUrl);
    response.cookies.delete('oculide_token');
    response.cookies.delete('oculide_role');
    return response;
  }

  // 4. Kiểm tra phân quyền truy cập theo vai trò (Role-Based Access Control)
  if (pathname.startsWith('/admin') && userRole !== 'admin') {
    const target = userRole === 'instructor' ? '/instructor/dashboard' : '/student/dashboard';
    return NextResponse.redirect(new URL(target, request.url));
  }

  if (pathname.startsWith('/instructor') && userRole !== 'instructor' && userRole !== 'admin') {
    return NextResponse.redirect(new URL('/student/dashboard', request.url));
  }

  if (pathname.startsWith('/student') && userRole !== 'student') {
    const target = userRole === 'admin' ? '/admin/dashboard' : '/instructor/dashboard';
    return NextResponse.redirect(new URL(target, request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/login',
    '/admin/:path*',
    '/instructor/:path*',
    '/student/:path*',
    '/profile',
  ],
};

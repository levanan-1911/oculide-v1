/** @type {import('next').NextConfig} */
const isProd = process.env.NODE_ENV === 'production';

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    const cspDirectives = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'" + (isProd ? '' : " 'unsafe-eval'"),
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      "connect-src 'self' https: wss: ws:",
      "media-src 'self' blob: https:",
      "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; ');

    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'geolocation=(), payment=(), usb=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
          { key: 'Content-Security-Policy', value: cspDirectives },
        ],
      },
    ];
  },
  async redirects() {
    return [
      {
        source: '/dashboard',
        destination: '/admin/dashboard',
        permanent: true,
      },
      {
        source: '/class-manager',
        destination: '/admin/classes',
        permanent: true,
      },
      {
        source: '/user-manager',
        destination: '/admin/users',
        permanent: true,
      },
      {
        source: '/question-manager',
        destination: '/admin/questions',
        permanent: true,
      },
      {
        source: '/schedule-manager',
        destination: '/admin/schedules',
        permanent: true,
      },
      {
        source: '/monitoring-manager',
        destination: '/admin/monitoring',
        permanent: true,
      },
      {
        source: '/report-manager',
        destination: '/admin/reports',
        permanent: true,
      },
      {
        source: '/system-manager',
        destination: '/admin/system',
        permanent: true,
      },
      {
        source: '/join',
        destination: '/student/exams',
        permanent: true,
      },
      {
        source: '/student/join',
        destination: '/student/exams',
        permanent: true,
      },
    ];
  },
  async rewrites() {
    const backendUrl = process.env.BACKEND_INTERNAL_URL || 'http://127.0.0.1:8000';
    const rules = [
      {
        source: '/api/:path*',
        destination: `${backendUrl}/api/:path*`,
      },
      {
        source: '/uploads/:path*',
        destination: `${backendUrl}/uploads/:path*`,
      },
    ];
    if (!isProd) {
      rules.push(
        {
          source: '/docs',
          destination: `${backendUrl}/docs`,
        },
        {
          source: '/openapi.json',
          destination: `${backendUrl}/openapi.json`,
        }
      );
    }
    return rules;
  },
};

module.exports = nextConfig;

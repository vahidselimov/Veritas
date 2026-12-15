const isProduction = process.env.NODE_ENV === 'production';

// Next.js writes inline scripts and styles; only development needs eval.
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isProduction ? '' : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false, // Security: suppress X-Powered-By: Next.js
  serverExternalPackages: ['pdfjs-dist'],
  // Middleware would otherwise cut upload bodies at 10 MB. src/lib/request-guard.ts refuses larger ones.
  experimental: { middlewareClientMaxBodySize: '250mb' },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: contentSecurityPolicy,
          },
          {
            key: 'X-DNS-Prefetch-Control',
            value: 'on',
          },
          {
            key: 'X-Frame-Options',
            value: 'DENY',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=()',
          },
        ],
      },
    ];
  },
  webpack: (config) => {
    config.resolve.alias.canvas = false;
    config.resolve.alias.encoding = false;
    return config;
  },
  async rewrites() {
    // API documentation is for development; the .NET API does not serve it in production either.
    if (isProduction) return [];
    return [
      {
        source: '/swagger/:path*',
        destination: 'http://localhost:5000/swagger/:path*',
      },
      {
        source: '/swagger',
        destination: 'http://localhost:5000/swagger/index.html',
      },
    ];
  },
};

export default nextConfig;

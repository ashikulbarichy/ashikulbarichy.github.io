const supabaseHost = (() => {
  try {
    return process.env.NEXT_PUBLIC_SUPABASE_URL
      ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).host
      : '*.supabase.co'
  } catch {
    return '*.supabase.co'
  }
})()

const contentSecurityPolicy = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://cdn.sanity.io",
  `connect-src 'self' https://${supabaseHost} wss://${supabaseHost}`,
  'frame-src https:',
  'upgrade-insecure-requests',
].join('; ')

const securityHeaders = [
  { key: 'Content-Security-Policy', value: contentSecurityPolicy },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
]

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,

  images: {
    // The site renders images with plain <img>, not next/image. Leaving the
    // optimizer on keeps /_next/image reachable, including AVIF/SVG paths
    // that have had remote-code-execution advisories on Next 14.
    unoptimized: true,
    remotePatterns: [
      // Sanity's image CDN
      { protocol: 'https', hostname: 'cdn.sanity.io' },
    ],
  },

  async redirects() {
    return [
      // The old app was hash-routed, so the projects page lived at /#/projects.
      // A server cannot see the fragment, but plenty of people have the
      // ?/projects form saved from the old GitHub Pages SPA shim. Catch it.
      {
        source: '/',
        has: [{ type: 'query', key: '/projects' }],
        destination: '/projects',
        permanent: true,
      },
    ]
  },

  async headers() {
    return [
      {
        source: '/:path*',
        headers: securityHeaders,
      },
      {
        // The SEO text files should be cacheable but revalidate often enough
        // that a Sanity edit shows up quickly.
        source: '/:path(llms.txt|humans.txt)',
        headers: [
          { key: 'Content-Type', value: 'text/plain; charset=utf-8' },
          { key: 'Cache-Control', value: 'public, max-age=0, s-maxage=60, stale-while-revalidate=300' },
        ],
      },
    ]
  },
}

export default nextConfig

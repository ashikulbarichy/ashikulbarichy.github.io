import { SITE_URL } from '@/lib/seo/site'

/**
 * HTTPS URL checks for live project previews.
 *
 * Shared by the server probe and the iframe renderer. No Node-only imports,
 * so the client component can refuse an unsafe src even if a flag is wrong.
 */

export function embedderOrigins(): string[] {
  const origins = new Set<string>()
  try {
    origins.add(new URL(SITE_URL).origin)
  } catch {
    origins.add('https://www.ashikulbari.com')
  }

  origins.add('https://ashikulbari.com')
  origins.add('https://www.ashikulbari.com')

  if (process.env.NODE_ENV !== 'production') {
    origins.add('http://localhost:3000')
    origins.add('http://127.0.0.1:3000')
  }

  const vercelHost = process.env.VERCEL_URL?.replace(/^https?:\/\//, '')
  if (vercelHost) origins.add(`https://${vercelHost}`)

  return [...origins]
}

function isIpLiteral(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '')
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return true
  return host.includes(':')
}

export function normalizeHttpsUrl(value: string): string | null {
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'https:') return null
    if (url.username || url.password) return null
    if (!url.hostname) return null
    if (url.port && url.port !== '443') return null
    if (isIpLiteral(url.hostname)) return null
    if (isOwnOrigin(url)) return null
    return url.toString()
  } catch {
    return null
  }
}

export function isOwnOrigin(url: URL): boolean {
  return embedderOrigins().includes(url.origin)
}

/** True when a browser may load this URL in the preview iframe. */
export function isSafePreviewSrc(value: string | null | undefined): boolean {
  return Boolean(value && normalizeHttpsUrl(value))
}

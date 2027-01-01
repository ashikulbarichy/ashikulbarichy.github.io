import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { unstable_cache } from 'next/cache'
import { TAGS } from '@/lib/sanity/queries'
import { SITE_URL } from '@/lib/seo/site'
import type { Project } from '@/lib/types'

const FETCH_TIMEOUT_MS = 5000
const MAX_REDIRECTS = 5
const USER_AGENT =
  'Mozilla/5.0 (compatible; AshikulPortfolioPreview/1.0; +https://www.ashikulbari.com)'

/**
 * Whether a Sanity projectUrl can be shown in an iframe on this site.
 *
 * The browser cannot inspect a cross-origin frame, and a blocked iframe still
 * fires `load`, so this check reads the live response headers instead.
 * `isLive` is ignored: any project with a usable projectUrl is eligible.
 */
export async function canEmbedProjectUrl(projectUrl: string): Promise<boolean> {
  const normalized = normalizeHttpsUrl(projectUrl)
  if (!normalized) return false
  return checkFramingCached(normalized)
}

/** Attach `canEmbedLive` for every project that will be rendered in a preview. */
export async function withLivePreview(projects: Project[]): Promise<Project[]> {
  return Promise.all(
    projects.map(async (project) => ({
      ...project,
      canEmbedLive: project.projectUrl
        ? await canEmbedProjectUrl(project.projectUrl)
        : false,
    }))
  )
}

const checkFramingCached = unstable_cache(
  async (url: string) => probeFraming(url),
  ['live-preview-framing'],
  { tags: [TAGS.all, TAGS.project], revalidate: 30 }
)

export function normalizeHttpsUrl(value: string): string | null {
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'https:') return null
    if (url.username || url.password) return null
    if (!url.hostname) return null
    return url.toString()
  } catch {
    return null
  }
}

async function probeFraming(startUrl: string): Promise<boolean> {
  try {
    let current = startUrl

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const parsed = new URL(current)
      if (parsed.protocol !== 'https:') return false
      if (await isBlockedHost(parsed.hostname)) return false

      const response = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          'User-Agent': USER_AGENT,
        },
      })

      // Drain or cancel the body so the connection can close.
      void response.body?.cancel()

      if (isRedirect(response.status)) {
        const location = response.headers.get('location')
        if (!location) return false
        current = new URL(location, current).toString()
        continue
      }

      if (!response.ok) return false
      return allowsEmbedding(response.headers, embedderOrigins())
    }

    return false
  } catch (err) {
    console.error('[live-preview] framing check failed:', startUrl, err)
    return false
  }
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308
}

function embedderOrigins(): string[] {
  const origins = new Set<string>()
  try {
    origins.add(new URL(SITE_URL).origin)
  } catch {
    origins.add('https://www.ashikulbari.com')
  }

  if (process.env.NODE_ENV !== 'production') {
    origins.add('http://localhost:3000')
    origins.add('http://127.0.0.1:3000')
  }

  const vercelHost = process.env.VERCEL_URL?.replace(/^https?:\/\//, '')
  if (vercelHost) origins.add(`https://${vercelHost}`)

  return [...origins]
}

export function allowsEmbedding(headers: Headers, ancestors: string[]): boolean {
  const csp = headers.get('content-security-policy')
  const frameAncestorLists = csp ? readFrameAncestorLists(csp) : []

  // When CSP frame-ancestors is present, browsers use it and ignore X-Frame-Options.
  // Every policy that declares the directive must allow the embedder.
  if (frameAncestorLists.length > 0) {
    return ancestors.some((origin) =>
      frameAncestorLists.every((list) => ancestorListAllows(list, origin))
    )
  }

  const xfo = headers.get('x-frame-options')?.trim().toLowerCase()
  if (!xfo) return true
  if (xfo === 'deny' || xfo === 'sameorigin') return false
  // ALLOW-FROM is obsolete and not honoured by modern browsers.
  if (xfo.startsWith('allow-from')) return false
  return true
}

function readFrameAncestorLists(csp: string): string[][] {
  // Multiple policies may be joined with commas. Keep every frame-ancestors
  // list so the caller can require all of them, matching browser behaviour.
  return [...csp.matchAll(/(?:^|[,;])\s*frame-ancestors\s+([^;,]+)/gi)].map((match) =>
    match[1]
      .trim()
      .split(/\s+/)
      .filter(Boolean)
  )
}

function ancestorListAllows(list: string[], embedderOrigin: string): boolean {
  if (list.includes("'none'")) return false
  if (list.includes('*')) return true

  let embedder: URL
  try {
    embedder = new URL(embedderOrigin)
  } catch {
    return false
  }

  return list.some((token) => sourceMatches(token, embedder))
}

function sourceMatches(token: string, embedder: URL): boolean {
  const value = token.trim()
  if (!value || value === "'self'" || value === "'none'") return false
  if (value === "'unsafe-inline'" || value === "'unsafe-eval'") return false

  try {
    if (value.endsWith(':') && !value.includes('//')) {
      return embedder.protocol === value
    }

    const source = value.includes('://') ? new URL(value) : new URL(`https://${value}`)
    if (source.protocol !== embedder.protocol) return false
    if (source.hostname.startsWith('*.')) {
      const suffix = source.hostname.slice(1)
      return embedder.hostname.endsWith(suffix)
    }
    return source.hostname === embedder.hostname
  } catch {
    return false
  }
}

async function isBlockedHost(hostname: string): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '0.0.0.0'
  ) {
    return true
  }

  if (isIP(host)) return isPrivateIp(host)

  try {
    const records = await lookup(host, { all: true })
    if (records.length === 0) return true
    return records.some((record) => isPrivateIp(record.address))
  } catch {
    return true
  }
}

function isPrivateIp(address: string): boolean {
  const ip = address.toLowerCase()

  if (ip === '::1' || ip === '::') return true
  if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:')) return true

  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
  const v4 = mapped ? mapped[1] : ip
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(v4)) return false

  const [a, b] = v4.split('.').map(Number)
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  return false
}

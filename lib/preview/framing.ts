import dns from 'node:dns'
import { lookup } from 'node:dns/promises'
import https from 'node:https'
import { isIP } from 'node:net'
import { unstable_cache } from 'next/cache'
import { TAGS } from '@/lib/sanity/queries'
import type { Project } from '@/lib/types'
import {
  embedderOrigins,
  isOwnOrigin,
  normalizeHttpsUrl,
} from '@/lib/preview/url'

export { normalizeHttpsUrl } from '@/lib/preview/url'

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

async function probeFraming(startUrl: string): Promise<boolean> {
  try {
    let current = startUrl

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const parsed = new URL(current)
      if (parsed.protocol !== 'https:') return false
      if (parsed.port && parsed.port !== '443') return false
      if (isOwnOrigin(parsed)) return false
      if (await isBlockedHost(parsed.hostname)) return false

      const response = await fetchPinned(current)

      if (isRedirect(response.status)) {
        const location = response.headers.get('location')
        if (!location) return false
        current = new URL(location, current).toString()
        continue
      }

      if (response.status < 200 || response.status >= 300) return false
      return allowsEmbedding(response.headers, embedderOrigins())
    }

    return false
  } catch (err) {
    console.error('[live-preview] framing check failed:', startUrl, err)
    return false
  }
}

/**
 * Fetch with DNS pinned at connect time.
 *
 * A lookup-then-fetch sequence can be rebound to a private address between
 * the check and the TCP connection. The custom lookup rejects any resolved
 * address that is not a public unicast IP, including on redirect hops.
 */
function fetchPinned(url: string): Promise<{ status: number; headers: Headers }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url)
    const req = https.request(
      {
        protocol: 'https:',
        hostname: parsed.hostname,
        port: 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          'User-Agent': USER_AGENT,
        },
        timeout: FETCH_TIMEOUT_MS,
        servername: parsed.hostname,
        lookup: pinnedLookup,
      },
      (res) => {
        res.resume()
        const headers = new Headers()
        for (const [key, value] of Object.entries(res.headers)) {
          if (typeof value === 'string') headers.set(key, value)
          else if (Array.isArray(value)) headers.set(key, value.join(', '))
        }
        resolve({ status: res.statusCode ?? 0, headers })
      }
    )

    req.on('error', reject)
    req.on('timeout', () => {
      req.destroy()
      reject(new Error('framing check timed out'))
    })
    req.end()
  })
}

function pinnedLookup(
  hostname: string,
  options: dns.LookupOptions,
  callback: (
    err: NodeJS.ErrnoException | null,
    address: string | dns.LookupAddress[],
    family?: number
  ) => void
) {
  dns.lookup(hostname, { all: true, verbatim: true }, (err, addresses) => {
    if (err) {
      callback(err, '', 4)
      return
    }

    const records = addresses ?? []
    if (records.length === 0 || records.some((record) => isPrivateIp(record.address))) {
      const blocked = Object.assign(new Error('blocked host'), { code: 'ENOTFOUND' })
      callback(blocked, '', 4)
      return
    }

    if (options.all) {
      callback(null, records)
      return
    }

    callback(null, records[0].address, records[0].family)
  })
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308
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
    host === '0.0.0.0' ||
    host === 'metadata.google.internal'
  ) {
    return true
  }

  if (isIP(host)) return true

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
  if (ip.startsWith('ff')) return true

  const mappedDotted = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
  const mappedHex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/)
  let v4 = mappedDotted ? mappedDotted[1] : ip
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16)
    const lo = parseInt(mappedHex[2], 16)
    v4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`
  }
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(v4)) {
    if (!ip.includes(':')) return true
    if (ip.startsWith('2001:db8:')) return true
    // Allow global unicast (2000::/3) and nothing else.
    return !(ip.startsWith('2') || ip.startsWith('3'))
  }

  const [a, b] = v4.split('.').map(Number)
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a === 192 && b === 0) return true
  if (a === 198 && (b === 18 || b === 19)) return true
  if (a >= 224) return true
  return false
}

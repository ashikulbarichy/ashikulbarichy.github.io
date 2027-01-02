/**
 * Allowlists for URLs that come from Sanity or other untrusted content.
 *
 * React will put a javascript: value into href/src. CMS fields are typed as
 * URLs, but a compromised token or a pasted value can still be a script URL,
 * so every outbound link and media source is checked before render.
 */

const HTTP_PROTOCOLS = new Set(['http:', 'https:'])

export function safeHttpUrl(value: string | null | undefined): string | undefined {
  if (!value) return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined

  try {
    const url = new URL(trimmed)
    if (!HTTP_PROTOCOLS.has(url.protocol)) return undefined
    if (url.username || url.password) return undefined
    return url.toString()
  } catch {
    return undefined
  }
}

/** Same-origin path or an http(s) URL. Used for images and CMS media. */
export function safeImageSrc(value: string | null | undefined): string | undefined {
  if (!value) return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.includes('\\')) {
    return trimmed
  }
  return safeHttpUrl(trimmed)
}

/** Same-origin path or an http(s) URL. Used for CMS nav items. */
export function safeNavHref(value: string | null | undefined): string | undefined {
  if (!value) return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  if (trimmed.startsWith('#') && !trimmed.includes('\\')) return trimmed
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.includes('\\')) {
    return trimmed
  }
  return safeHttpUrl(trimmed)
}

export function safeMailto(email: string | null | undefined): string | undefined {
  if (!email) return undefined
  const trimmed = email.trim()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return undefined
  return `mailto:${trimmed}`
}

/** Post-login redirect target: only /sam and nested /sam/ paths. */
export function safeSamNextPath(next: string | null | undefined): string {
  if (!next) return '/sam'
  if (next.includes('\\') || next.includes('://') || next.startsWith('//')) return '/sam'
  if (next === '/sam' || next.startsWith('/sam/')) return next
  return '/sam'
}

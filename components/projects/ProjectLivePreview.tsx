'use client'

import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { isSafePreviewSrc, normalizeHttpsUrl } from '@/lib/preview/url'
import { safeImageSrc } from '@/lib/safe-url'

const DESKTOP_WIDTH = 1280
const DESKTOP_HEIGHT = 720

interface ProjectLivePreviewProps {
  image: string
  title: string
  imageAlt?: string
  liveUrl?: string
  canEmbedLive?: boolean
  /** Only the active card loads the live site. */
  active?: boolean
  imageClassName?: string
  imageStyle?: CSSProperties
}

/**
 * Cover image, with a view-only iframe of the live site when framing is allowed.
 *
 * The iframe is the live website itself. pointer-events are disabled so
 * carousel tilt, drag, and scroll keep working; the existing Live Site link
 * opens the real page.
 */
export default function ProjectLivePreview({
  image,
  title,
  imageAlt,
  liveUrl,
  canEmbedLive = false,
  active = true,
  imageClassName = 'w-full h-full object-cover pointer-events-none',
  imageStyle,
}: ProjectLivePreviewProps) {
  const slotRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.35)
  const previewSrc = liveUrl ? normalizeHttpsUrl(liveUrl) : null
  const showLive = Boolean(active && canEmbedLive && previewSrc && isSafePreviewSrc(previewSrc))

  useEffect(() => {
    const slot = slotRef.current
    if (!slot) return

    const update = () => {
      const width = slot.clientWidth
      if (width > 0) setScale(width / DESKTOP_WIDTH)
    }

    update()
    const observer = new ResizeObserver(update)
    observer.observe(slot)
    return () => observer.disconnect()
  }, [])

  return (
    <div ref={slotRef} className="relative h-full w-full overflow-hidden">
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={safeImageSrc(image)}
          alt={imageAlt || title}
          className={imageClassName}
          draggable={false}
          style={imageStyle}
        />
      ) : null}

      {showLive ? (
        <iframe
          src={previewSrc ?? undefined}
          title={`${title} live preview`}
          aria-hidden
          tabIndex={-1}
          loading="lazy"
          referrerPolicy="no-referrer"
          sandbox="allow-scripts allow-same-origin"
          className="pointer-events-none absolute left-0 top-0 border-0"
          style={{
            width: DESKTOP_WIDTH,
            height: DESKTOP_HEIGHT,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
          }}
        />
      ) : null}
    </div>
  )
}

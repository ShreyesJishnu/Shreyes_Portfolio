import { useEffect, useMemo, useState } from 'react'

// Liquid glass, the refraction half of it.
//
// Frosting a panel is just backdrop-filter: blur(). What makes glass read as
// glass is that it *bends* what is behind it, hardest at the rim and not at
// all through the middle. That needs a displacement map: an image whose red
// and green channels say how far to push each backdrop pixel sideways and
// down. feDisplacementMap reads 128 as "no offset", so the map is a flat grey
// field with a bright/dark ring baked into its edges.
//
// Technique borrowed from rdev/liquid-glass-react (MIT), which in turn adapts
// shuding/liquid-glass. The map here is generated from scratch rather than
// copied: a rounded-rect signed distance field, pushed outward along the
// radial direction, faded in over the last stretch before the edge.

const SIZE = 192
// How far into the panel the bending reaches, in map units (half-width = 0.5).
const EDGE = 0.3
const RADIUS = 0.34

/** Signed distance to a rounded rectangle. Negative inside, zero on the edge. */
function roundedRectSDF(x, y, halfW, halfH, radius) {
  const qx = Math.abs(x) - (halfW - radius)
  const qy = Math.abs(y) - (halfH - radius)
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0))
  return Math.min(Math.max(qx, qy), 0) + outside - radius
}

function smoothStep(a, b, t) {
  const x = Math.max(0, Math.min(1, (t - a) / (b - a)))
  return x * x * (3 - 2 * x)
}

function buildDisplacementMap() {
  const canvas = document.createElement('canvas')
  canvas.width = SIZE
  canvas.height = SIZE
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  const image = ctx.createImageData(SIZE, SIZE)
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const ux = x / (SIZE - 1) - 0.5
      const uy = y / (SIZE - 1) - 0.5
      const distance = roundedRectSDF(ux, uy, 0.5, 0.5, RADIUS)

      // 0 through the middle of the panel, 1 at the rim: glass is flat in the
      // centre and all of its distortion lives in the curve at the edge.
      const bend = smoothStep(-EDGE, 0, distance)
      const length = Math.hypot(ux, uy) || 1
      const dx = (ux / length) * bend
      const dy = (uy / length) * bend

      const i = (y * SIZE + x) * 4
      image.data[i] = Math.round(128 + dx * 127)
      image.data[i + 1] = Math.round(128 + dy * 127)
      // Blue mirrors green: some engines sample a third channel, and a flat
      // 128 there is never wrong.
      image.data[i + 2] = Math.round(128 + dy * 127)
      image.data[i + 3] = 255
    }
  }
  ctx.putImageData(image, 0, 0)
  return canvas.toDataURL()
}

/**
 * Chromium runs url() inside backdrop-filter. Safari and Firefox parse the
 * property but drop the filter reference, so they get the frosting and none of
 * the bending — the same limitation the original library documents. The class
 * lets CSS hand them a flat fallback instead of a panel that looks broken.
 */
function supportsBackdropFilterUrl() {
  if (typeof CSS === 'undefined' || !CSS.supports) return false
  return CSS.supports('backdrop-filter', 'url("#a")')
}

// Mounted once. Every glass panel points at the same two filters, so the map
// is generated a single time no matter how many panels are on screen.
export default function GlassFilter() {
  const [map, setMap] = useState(null)

  const supported = useMemo(supportsBackdropFilterUrl, [])

  useEffect(() => {
    if (!supported) return
    document.documentElement.dataset.glass = 'on'
    setMap(buildDisplacementMap())
    return () => {
      delete document.documentElement.dataset.glass
    }
  }, [supported])

  if (!supported || !map) return null

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      // out of flow and out of the tree's reading order; it exists only to
      // carry the filter definitions
      style={{ position: 'absolute', width: 0, height: 0, pointerEvents: 'none' }}
    >
      <defs>
        {/* The map is stretched to each panel it is used on, so one image
            serves a wide banner and a small button alike. A very wide panel
            stretches the corner curve with it, which is visible but reads as
            a wider bevel rather than as a defect. */}
        <filter
          id="glass-edge"
          x="0%"
          y="0%"
          width="100%"
          height="100%"
          colorInterpolationFilters="sRGB"
        >
          <feImage
            href={map}
            result="map"
            x="0%"
            y="0%"
            width="100%"
            height="100%"
            preserveAspectRatio="none"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="map"
            scale="42"
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>

        {/* A small chip is only a few tens of pixels tall, and the map is
            stretched to whatever it is applied to, so the large scale would
            swallow it whole. */}
        <filter
          id="glass-edge-sm"
          x="0%"
          y="0%"
          width="100%"
          height="100%"
          colorInterpolationFilters="sRGB"
        >
          <feImage
            href={map}
            result="map"
            x="0%"
            y="0%"
            width="100%"
            height="100%"
            preserveAspectRatio="none"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="map"
            scale="14"
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>

        {/* Chromatic aberration: the same bend at three strengths, one per
            channel, recombined. Real glass splits colour hardest where it
            bends hardest, which is exactly the rim. */}
        <filter
          id="glass-edge-chroma"
          x="0%"
          y="0%"
          width="100%"
          height="100%"
          colorInterpolationFilters="sRGB"
        >
          <feImage
            href={map}
            result="map"
            x="0%"
            y="0%"
            width="100%"
            height="100%"
            preserveAspectRatio="none"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="map"
            scale="36"
            xChannelSelector="R"
            yChannelSelector="G"
            result="red"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="map"
            scale="44"
            xChannelSelector="R"
            yChannelSelector="G"
            result="green"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="map"
            scale="52"
            xChannelSelector="R"
            yChannelSelector="G"
            result="blue"
          />
          <feColorMatrix
            in="red"
            result="redOnly"
            values="1 0 0 0 0
                    0 0 0 0 0
                    0 0 0 0 0
                    0 0 0 1 0"
          />
          <feColorMatrix
            in="green"
            result="greenOnly"
            values="0 0 0 0 0
                    0 1 0 0 0
                    0 0 0 0 0
                    0 0 0 1 0"
          />
          <feColorMatrix
            in="blue"
            result="blueOnly"
            values="0 0 0 0 0
                    0 0 0 0 0
                    0 0 1 0 0
                    0 0 0 1 0"
          />
          <feBlend in="redOnly" in2="greenOnly" mode="screen" result="rg" />
          <feBlend in="rg" in2="blueOnly" mode="screen" />
        </filter>
      </defs>
    </svg>
  )
}

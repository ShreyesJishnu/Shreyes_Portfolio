import { useEffect, useRef } from 'react'
import ProjectCard from './ProjectCard'
import { isMobileViewport, useReducedMotion } from '../scene/budget'

// A horizontal rail of project cards: three across, the rest a wheel away.
export default function CardRail({ label, items, visited, onOpen, paused }) {
  const ref = useRef(null)
  const reducedMotion = useReducedMotion()

  useEffect(() => {
    const el = ref.current
    if (!el) return

    // A vertical wheel over the rail moves it sideways — but only while it has
    // somewhere to go. At either end the event is left alone so the page scrolls
    // on, which is what keeps this a rail and not a trap.
    const onWheel = (e) => {
      // trackpads already send horizontal deltas; don't fight them
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return

      const max = el.scrollWidth - el.clientWidth
      if (max <= 0) return

      const next = el.scrollLeft + e.deltaY
      if (next < 0 || next > max) return

      e.preventDefault()
      el.scrollLeft = next
    }

    // React attaches wheel handlers passively, so preventDefault needs its own
    // listener registered non-passive.
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  // The rail is bent around a drum: a card's angle is a function of how far it
  // sits from the centre of the visible box, so the row reads as the mouth of a
  // tube rather than a flat strip. Only the scalar is written here (--tube-t,
  // 0 in the middle and +/-1 at the edges); the geometry it drives lives in CSS.
  //
  // Measured from offsetLeft rather than a bounding rect on purpose: the rect
  // of a rotated card is the *transformed* box, so reading it to decide the
  // rotation would feed the transform back into its own input.
  useEffect(() => {
    const el = ref.current
    if (!el || reducedMotion) return

    let raf = 0
    // where each card's curve actually is, as opposed to where the scroll
    // position says it should be
    const eased = new WeakMap()

    const frame = () => {
      raf = 0
      const half = el.clientWidth / 2
      if (half <= 0) return
      const mid = el.scrollLeft + half

      // What counts as "one unit away from the middle". On the desktop three
      // cards share the box, so half its width is the right yardstick. On a
      // phone one card fills it and its neighbour is a whole card-step out —
      // measured against half the box that lands at 1.55, which the squared
      // falloff turns into nothing at all. So there, a step is the unit.
      const step =
        el.children.length > 1 ? el.children[1].offsetLeft - el.children[0].offsetLeft : 0
      const span = isMobileViewport && step > 0 ? step : half

      let settled = true

      for (const card of el.children) {
        const centre = card.offsetLeft + card.offsetWidth / 2
        const target = Math.max(-1.5, Math.min(1.5, (centre - mid) / span))

        // Chased rather than assigned: writing the scroll position straight
        // into the curve makes the whole row swing on every wheel tick, which
        // is accurate and horrible to look at. The first frame lands exactly,
        // so nothing animates in from the wrong place on load.
        const prev = eased.has(card) ? eased.get(card) : target
        const next = prev + (target - prev) * 0.18
        const done = Math.abs(target - next) < 0.002
        const value = done ? target : next
        eased.set(card, value)

        card.style.setProperty('--tube-t', value.toFixed(3))
        // Siblings on a flattened parent paint in DOM order, so without this
        // the card furthest down the rail covers the one standing proud of it.
        // Nearest the reader wins instead.
        card.style.zIndex = String(Math.round(40 - Math.abs(value) * 20))
        if (!done) settled = false
      }

      // keep going only while something is still moving
      if (!settled) raf = requestAnimationFrame(frame)
    }

    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(frame)
    }

    frame()
    el.addEventListener('scroll', schedule, { passive: true })
    // cards resize with the viewport, and the rail's own width sets the scale
    const ro = new ResizeObserver(schedule)
    ro.observe(el)

    return () => {
      cancelAnimationFrame(raf)
      el.removeEventListener('scroll', schedule)
      ro.disconnect()
    }
  }, [reducedMotion, items])

  // Column width and the run-up at either end, from one measurement.
  //
  // Without the run-up the first card can only ever sit in the leftmost slot
  // and the last in the rightmost, so neither can be the centred, enlarged
  // one — the rail has a first and last card you can never actually look at.
  // The padding that fixes it is half the box minus half a card, which means
  // it depends on the card width, which in CSS depends on the padding. That
  // circle is why the width is computed here instead.
  //
  // clientWidth is the element's inner width and does not move when its own
  // padding changes, so this does not feed back into itself.
  useEffect(() => {
    const el = ref.current
    if (!el) return

    const layout = () => {
      const cs = getComputedStyle(el)
      const perView = parseFloat(cs.getPropertyValue('--per-view'))
      const gap = parseFloat(cs.columnGap) || 0
      const box = el.clientWidth
      if (!perView || perView <= 0 || box <= 0) return

      const card = (box - gap * (perView - 1)) / perView
      const lead = Math.max(0, (box - card) / 2)
      el.style.setProperty('--rail-card', `${card.toFixed(2)}px`)
      el.style.setProperty('--rail-lead', `${lead.toFixed(2)}px`)
    }

    layout()
    const ro = new ResizeObserver(layout)
    ro.observe(el)
    return () => ro.disconnect()
  }, [items])

  // Snapping is done here rather than with scroll-snap-type. A CSS snap area is
  // the element's *transformed* box, so on the curved rail every re-snap moves
  // the cards, which moves the targets, which re-snaps: the rail walks itself
  // to one end. This waits for the scroll to go quiet instead, then eases to
  // the nearest card. Phone only — one card fills the screen there, so landing
  // between two is a dead end; a mouse wheel on the desktop rail is better off
  // left alone.
  useEffect(() => {
    const el = ref.current
    if (!el || !isMobileViewport) return

    let idle = 0
    // true only while the rail is running our own eased scroll, so a settle is
    // never mistaken for the reader starting a new swipe
    let settling = false
    // index the current gesture began from, or null between gestures. Derived
    // when a burst of scrolling starts rather than remembered across them: a
    // remembered index goes stale the moment anything moves the rail that we
    // did not see, and a stale anchor drags the reader to a card they were
    // never near. That was the jump.
    let anchor = null

    // where each card sits when it is the centred one
    const restingPlaces = () => {
      const pad = parseFloat(getComputedStyle(el).paddingLeft) || 0
      const max = el.scrollWidth - el.clientWidth
      return Array.from(el.children, (card) =>
        Math.max(0, Math.min(max, card.offsetLeft - pad))
      )
    }

    const nearestTo = (places, x) => {
      let best = 0
      for (let i = 1; i < places.length; i += 1) {
        if (Math.abs(places[i] - x) < Math.abs(places[best] - x)) best = i
      }
      return best
    }

    const settle = () => {
      const places = restingPlaces()
      if (!places.length) return

      // One flick moves one card. Momentum on a phone will happily carry four
      // of them past, which is what made the row feel like it was getting away
      // from you rather than being steered. The limit is measured from where
      // this gesture started, so it can only ever hold you back — never carry
      // you somewhere you were not heading.
      const landed = nearestTo(places, el.scrollLeft)
      const base = anchor === null ? landed : anchor
      const index = Math.max(base - 1, Math.min(base + 1, landed))
      anchor = null

      const target = places[index]
      if (Math.abs(target - el.scrollLeft) < 2) return
      settling = true
      el.scrollTo({ left: target, behavior: 'smooth' })
    }

    const onScroll = () => {
      // The first scroll of a burst is the start of a gesture, and where the
      // rail is right now is the only honest answer for where it began.
      if (!settling && anchor === null) {
        anchor = nearestTo(restingPlaces(), el.scrollLeft)
      }

      clearTimeout(idle)
      idle = setTimeout(() => {
        // Scrolling has stopped. If that was our own settle finishing, the
        // rail is already parked; otherwise the reader has let go. Waiting for
        // the scroll to actually stop beats guessing a duration, which is what
        // left the old code's idea of the current card out of step.
        if (settling) {
          settling = false
          anchor = null
          return
        }
        settle()
      }, 120)
    }

    // A finger always wins: cancel any settle in flight and take this position
    // as the new starting point.
    const onDown = () => {
      settling = false
      anchor = nearestTo(restingPlaces(), el.scrollLeft)
    }

    el.addEventListener('pointerdown', onDown, { passive: true })
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      clearTimeout(idle)
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('scroll', onScroll)
    }
  }, [])

  // One layout everywhere. The phone shows a single card per screen instead of
  // three; that is a column width, set in CSS, not a different component.
  const layout = 'rail'

  return (
    <div className="rail-tube" data-layout={layout}>
    <div
      className="cards"
      ref={ref}
      data-layout={layout}
      // only a scrollable region needs to be reachable without a pointer
      tabIndex={0}
      role="group"
      aria-label={label}
    >
      {items.map((p, i) => (
        <ProjectCard
          key={p.slug}
          project={p}
          index={i}
          visited={visited.has(p.slug)}
          onOpen={onOpen}
          paused={paused}
          scrollRoot={ref}
          compact={false}
        />
      ))}
    </div>
    </div>
  )
}

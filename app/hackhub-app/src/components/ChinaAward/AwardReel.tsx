import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { AwardEvent, Locale } from '../../services/awardDirectoryService'
import { backdrop, eventPath, text, theme } from './awardPresentation'

export function AwardReel({ events, locale }: { events: AwardEvent[]; locale: Locale }) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [cycle, setCycle] = useState(0)
  const [paused, setPaused] = useState(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
  const [hovering, setHovering] = useState(false)
  const [focused, setFocused] = useState(false)
  const [hidden, setHidden] = useState(document.hidden)
  const [visible, setVisible] = useState(true)
  const reel = useRef<HTMLElement>(null)
  const touch = useRef<{ x: number; y: number } | null>(null)
  const swiped = useRef(false)
  const chapters = useRef<HTMLDivElement>(null)
  const zh = locale === 'zh'
  const index = Math.max(0, events.findIndex((item) => item.id === selectedId))
  const event = events[index]
  const hasEvents = events.length > 0

  useEffect(() => {
    const change = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', change)
    return () => document.removeEventListener('visibilitychange', change)
  }, [])

  useEffect(() => {
    if (!hasEvents || !reel.current || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting))
    observer.observe(reel.current)
    return () => observer.disconnect()
  }, [hasEvents])

  useEffect(() => {
    const strip = chapters.current
    const active = strip?.querySelector<HTMLButtonElement>('[aria-current="true"]')
    if (!strip || !active || strip.scrollWidth <= strip.clientWidth) return
    const bounds = strip.getBoundingClientRect()
    const button = active.getBoundingClientRect()
    if (button.left < bounds.left) strip.scrollLeft += button.left - bounds.left
    else if (button.right > bounds.right) strip.scrollLeft += button.right - bounds.right
  }, [event?.id, index, locale])

  if (!event) return null
  const advance = (next: number) => {
    setSelectedId(events[(next + events.length) % events.length].id)
    setCycle((last) => last + 1)
  }
  const title = text(event.definition.title, locale)
  const edition = /^20\d\d\s+\S+/.exec(title)?.[0]
  const stopped = paused || hidden || !visible || hovering || focused || events.length < 2

  return <section ref={reel} className="reel" aria-label={zh ? '焦点奖项' : 'Featured awards'}>
    <div className="rail" onMouseEnter={() => setHovering(true)} onMouseLeave={() => setHovering(false)}
      onFocus={() => setFocused(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false) }}
      onPointerDown={() => { swiped.current = false }}
      onTouchStart={(e) => {
        const first = e.touches[0]
        swiped.current = false
        touch.current = e.touches.length === 1 ? { x: first.clientX, y: first.clientY } : null
      }}
      onTouchCancel={() => { touch.current = null }}
      onTouchEnd={(e) => {
        const first = e.changedTouches[0]
        if (touch.current && first) {
          const dx = first.clientX - touch.current.x
          if (Math.abs(dx) >= 55 && Math.abs(dx) > Math.abs(first.clientY - touch.current.y)) {
            swiped.current = true
            if (events.length > 1) advance(index + (dx > 0 ? -1 : 1))
          }
        }
        touch.current = null
      }}
      onClickCapture={(e) => {
        if (swiped.current && e.detail > 0) e.preventDefault()
        swiped.current = false
      }}>
      <Link key={event.id} to={eventPath(event)} aria-label={title} className={`hero reel-slide ${theme(event)}`}
        style={backdrop(event.backgroundUrl ?? event.coverUrl)}>
        <div className="hero-copy">
          <div className="eyebrow">{zh ? '焦点活动' : 'Featured event'}</div>
          <h1>{edition && <span className="edition">{edition}</span>}{edition ? title.slice(edition.length).trim() : title}</h1>
          <p>{text(event.definition.summary, locale)}</p>
          <div className="hero-actions"><span className="cta">{zh ? '进入活动' : 'Go to Event'} <span aria-hidden>→</span></span></div>
        </div>
      </Link>
    </div>
    {events.length > 1 && <div className="reel-tools">
      <div className="reel-chapters" ref={chapters}>{events.map((item, i) => <button key={item.id} type="button" aria-current={i === index}
        aria-label={`${zh ? '显示' : 'Show '}${text(item.definition.title, locale)}`} title={text(item.definition.title, locale)} onClick={() => advance(i)}>
        <span>{text(item.definition.title, locale)}</span></button>)}</div>
      <output aria-live="off">{index + 1} / {events.length}</output>
      <button className="reel-arrow" type="button" aria-label={zh ? '上一个活动' : 'Previous event'} onClick={() => advance(index - 1)}>←</button>
      <button className="play-toggle" type="button" data-paused={paused} aria-label={paused ? (zh ? '播放轮播' : 'Play slideshow') : (zh ? '暂停轮播' : 'Pause slideshow')}
        onClick={() => setPaused(!paused)}>
        <svg viewBox="0 0 44 44" fill="none" aria-hidden="true">
          <defs><linearGradient id="award-ring"><stop stopColor="#ff7589" /><stop offset=".48" stopColor="#78d9ff" /><stop offset="1" stopColor="#77e3b8" /></linearGradient></defs>
          <circle className="ring-base" cx="22" cy="22" r="19" />
          <circle key={cycle} className="slide-progress" cx="22" cy="22" r="19" pathLength="100"
            style={{ animationPlayState: stopped ? 'paused' : 'running' }} onAnimationEnd={() => advance(index + 1)} />
        </svg>
        <span className="play-icon" aria-hidden />
      </button>
      <button className="reel-arrow" type="button" aria-label={zh ? '下一个活动' : 'Next event'} onClick={() => advance(index + 1)}>→</button>
    </div>}
  </section>
}

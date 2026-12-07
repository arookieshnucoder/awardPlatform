import { useEffect, useRef, type CSSProperties } from 'react'
import type { AwardEvent, Locale } from '../../services/awardDirectoryService'
import { formatDate, milestones, text, unscheduledStages } from './awardPresentation'
import './AwardTimeline.css'

const overviewStages = ['nomination', 'approval', 'voting', 'scoring'] as const

export function AwardTimeline({ event, locale }: { event: AwardEvent; locale: Locale }) {
  const stops = milestones(event, overviewStages)
  const unscheduled = unscheduledStages(event, overviewStages)
  const columns = Math.min(3, stops.length)
  const zone = event.definition.timezone
  const zh = locale === 'zh'
  const list = useRef<HTMLOListElement>(null)

  useEffect(() => {
    const timeline = list.current
    if (!timeline || typeof IntersectionObserver === 'undefined') return

    timeline.dataset.draw = 'waiting'
    const observer = new IntersectionObserver(entries => {
      const latest = entries[entries.length - 1]
      if (latest) timeline.dataset.draw = latest.isIntersecting ? 'playing' : 'waiting'
    })
    observer.observe(timeline)
    return () => observer.disconnect()
  }, [event.id, stops.length])

  return <section className="chapter award-timeline" id="timeline" aria-labelledby="award-timeline-title">
    <div className="award-timeline-heading">
      <h2 id="award-timeline-title">{zh ? '时间线' : 'Timeline'}</h2>
      {stops.length > 0 && <span>{zone}</span>}
    </div>
    {stops.length === 0 ? <p className="subtle">{zh ? '尚未设置活动时间。' : 'Event dates have not been set.'}</p> :
      <ol key={event.id} ref={list} data-draw={typeof IntersectionObserver === 'undefined' ? undefined : 'waiting'}
        style={{ '--timeline-columns': columns } as CSSProperties}>
        {stops.map(({ at, label }, index) => {
          const row = Math.floor(index / columns)
          const offset = index % columns
          const reverse = row % 2 === 1
          const turn = offset === columns - 1
          return <li key={label.en} style={{ '--timeline-step': index, '--timeline-row': row + 1, '--timeline-column': reverse ? columns - offset : offset + 1 } as CSSProperties}>
            {index < stops.length - 1 && <svg className={`timeline-connector${reverse ? ' reverse' : ''}${turn ? ' turn' : ''}`}
              viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
              <g className="timeline-progress">
                <path className="timeline-desktop-path" vectorEffect="non-scaling-stroke"
                  d={turn ? 'M0 0 C55 0 98 22 98 50 S55 100 0 100' : 'M0 50 H100'} />
                <path className="timeline-mobile-path" vectorEffect="non-scaling-stroke" d="M50 0 V100" />
              </g>
            </svg>}
            <span className="timeline-stop">
              <span className="timeline-dot" aria-hidden="true" />
              <strong>{text(label, locale)}</strong>
              <time dateTime={new Date(at).toISOString()}>{formatDate(at, locale, undefined, zone)}</time>
            </span>
          </li>
        })}
      </ol>}
    {unscheduled.length > 0 && <p className="subtle">{zh ? '未设置时间：' : 'Not scheduled: '}
      {unscheduled.map(stage => text(stage, locale)).join(zh ? '、' : ', ')}</p>}
  </section>
}

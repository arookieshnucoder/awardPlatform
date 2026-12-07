import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { AwardEvent } from '../../services/awardDirectoryService'
import { AwardTimeline } from './AwardTimeline'

const event: AwardEvent = {
  id: 'quality', slug: 'quality', entryType: 'configured', version: 1, featuredOrder: null,
  published: true, followed: false, canManage: false,
  definition: {
    title: { en: 'Quality award' }, organizer: 'Quality', nominationType: 'both', poolMode: 'combined',
    timezone: 'Asia/Shanghai', tracks: [], forms: {}, windows: {
      nomination: { opensAt: '2026-12-01T01:00:00Z', closesAt: '2026-12-02T01:00:00Z' },
      resubmission: { opensAt: '2026-12-01T02:00:00Z', closesAt: '2026-12-02T02:00:00Z' },
      scoring: { opensAt: '2026-12-02T01:00:00Z', closesAt: '2026-12-03T01:00:00Z' },
    },
  },
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('draws each consecutive segment on entry and resets on exit or a change of event', () => {
  const observe = vi.fn()
  const disconnect = vi.fn()
  let onVisibility!: (entries: { isIntersecting: boolean }[]) => void
  vi.stubGlobal('IntersectionObserver', class {
    observe = observe
    disconnect = disconnect
    constructor(callback: typeof onVisibility) { onVisibility = callback }
  })

  const { rerender, unmount } = render(<AwardTimeline event={event} locale="en" />)
  const list = screen.getByRole('list')
  expect(observe).toHaveBeenCalledWith(list)
  expect(list).toHaveAttribute('data-draw', 'waiting')
  const stops = screen.getAllByRole('listitem')
  expect(stops.map(stop => stop.style.getPropertyValue('--timeline-step'))).toEqual(['0', '1', '2', '3'])
  expect(list.querySelectorAll('svg')).toHaveLength(stops.length - 1)
  expect(stops[stops.length - 1].querySelector('svg')).toBeNull()
  // Future lines have no static underlay. The dot and both labels reveal together,
  // while their text remains available to screen readers throughout playback.
  for (const path of list.querySelectorAll('path')) expect(path.closest('.timeline-progress')).not.toBeNull()
  for (const stop of stops) {
    const content = stop.querySelector('.timeline-stop')!
    expect(content.querySelector('.timeline-dot')).not.toBeNull()
    expect(content.querySelector('strong')).toHaveTextContent(/opens|closes/)
    expect(content.querySelector('time')).toHaveAttribute('datetime')
    expect(content.closest('[aria-hidden="true"]')).toBeNull()
  }
  onVisibility([{ isIntersecting: true }])
  expect(list).toHaveAttribute('data-draw', 'playing')
  onVisibility([{ isIntersecting: false }])
  expect(list).toHaveAttribute('data-draw', 'waiting')
  onVisibility([{ isIntersecting: true }])
  expect(list).toHaveAttribute('data-draw', 'playing')

  rerender(<AwardTimeline event={{ ...event, id: 'second' }} locale="en" />)
  expect(disconnect).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('list')).toHaveAttribute('data-draw', 'waiting')
  expect(screen.getByRole('list')).not.toBe(list)
  unmount()
  expect(disconnect).toHaveBeenCalledTimes(2)
})

it('provides a static timeline without resubmission milestones when visibility observation is unavailable', () => {
  vi.stubGlobal('IntersectionObserver', undefined)
  render(<AwardTimeline event={event} locale="en" />)
  expect(screen.getByRole('list')).not.toHaveAttribute('data-draw')
  expect(screen.getAllByRole('listitem')).toHaveLength(4)
  expect(screen.getByRole('list').querySelectorAll('time')).toHaveLength(4)
  expect(screen.queryByText(/Resubmission/)).not.toBeInTheDocument()
})

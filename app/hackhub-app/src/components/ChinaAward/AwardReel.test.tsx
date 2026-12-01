import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { expect, it } from 'vitest'
import type { AwardEvent } from '../../services/awardDirectoryService'
import { AwardReel } from './AwardReel'

function award(slug: string, extra: Partial<AwardEvent> = {}): AwardEvent {
  return {
    id: slug, slug, entryType: 'configured', featuredOrder: null,
    published: true, followed: false, canManage: false, version: 1,
    definition: {
      title: { en: slug }, organizer: 'Engineering', nominationType: 'both',
      tracks: [], timezone: 'Asia/Shanghai', windows: {}, poolMode: 'separate', forms: {},
    },
    ...extra,
  }
}

function Path() {
  return <span data-testid="path">{useLocation().pathname}</span>
}

function reel(events: AwardEvent[]) {
  return <MemoryRouter><AwardReel events={events} locale="en" /><Path /></MemoryRouter>
}

it('uses one keyboard-accessible link for the complete slide and prioritizes the backdrop over the cover', async () => {
  const user = userEvent.setup()
  render(reel([award('quality', { backgroundUrl: '/backdrop.jpg', coverUrl: '/cover.jpg' })]))
  const link = screen.getByRole('link', { name: 'quality' })
  expect(link).toContainElement(screen.getByRole('heading', { name: 'quality' }))
  expect(link).toContainElement(screen.getByText('Go to Event'))
  expect(link.style.getPropertyValue('--image')).toContain('/backdrop.jpg')
  expect(screen.queryByRole('button')).toBeNull()
  await user.tab()
  expect(link).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(screen.getByTestId('path')).toHaveTextContent('/award-events/e/quality')
})

it('includes every supplied event, keeping chapter and arrow controls separate from navigation', () => {
  render(reel([award('quality'), award('digital-pioneer', { entryType: 'legacy' }), award('safety', { coverUrl: '/cover.jpg' })]))
  expect(screen.getAllByRole('button', { name: /^Show / })).toHaveLength(3)
  expect(screen.getByRole('button', { name: 'Show safety' })).toHaveTextContent('safety')
  fireEvent.click(screen.getByRole('button', { name: 'Show safety' }))
  expect(screen.getByRole('link', { name: 'safety' }).style.getPropertyValue('--image')).toContain('/cover.jpg')
  expect(screen.getByText('3 / 3')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Next event' }))
  expect(screen.getByRole('link', { name: 'quality' }).style.getPropertyValue('--image')).toBe('')
  fireEvent.click(screen.getByRole('button', { name: 'Next event' }))
  expect(screen.getByTestId('path').textContent).toBe('/')
  fireEvent.click(screen.getByRole('heading', { name: 'digital-pioneer' }))
  expect(screen.getByTestId('path')).toHaveTextContent('/DigitalPioneerAward')
})

it('keeps the selection with its event on refresh and selects a valid slide after removal', () => {
  const a = award('alpha'), b = award('bravo'), c = award('charlie')
  const view = render(reel([a, b, c]))
  fireEvent.click(screen.getByRole('button', { name: 'Show charlie' }))
  view.rerender(reel([c, b, a]))
  expect(screen.getByRole('link', { name: 'charlie' })).toBeInTheDocument()
  expect(screen.getByText('1 / 3')).toBeInTheDocument()
  view.rerender(reel([a, b]))
  expect(screen.getByRole('link', { name: 'alpha' })).toBeInTheDocument()
  expect(screen.getByText('1 / 2')).toBeInTheDocument()
  view.rerender(reel([]))
  expect(screen.queryByRole('region')).toBeNull()
})

it('changes slides on horizontal swipe without following the synthetic touch click', () => {
  render(reel([award('alpha'), award('bravo')]))
  const first = screen.getByRole('link', { name: 'alpha' })
  fireEvent.touchStart(first, { touches: [{ clientX: 200, clientY: 150 }] })
  fireEvent.touchEnd(first, { changedTouches: [{ clientX: 90, clientY: 155 }] })
  const second = screen.getByRole('link', { name: 'bravo' })
  fireEvent.click(second, { detail: 1 })
  expect(screen.getByTestId('path').textContent).toBe('/')
  fireEvent.touchStart(second, { touches: [{ clientX: 100, clientY: 155 }] })
  fireEvent.touchEnd(second, { changedTouches: [{ clientX: 100, clientY: 155 }] })
  fireEvent.click(second, { detail: 1 })
  expect(screen.getByTestId('path')).toHaveTextContent('/award-events/e/bravo')
})

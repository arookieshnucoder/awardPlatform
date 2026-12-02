import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MantineProvider } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import type { AwardEvent } from '../../services/awardDirectoryService'
import { awardWorkflow, type Candidate, type Evaluation, type EventNomination } from '../../services/configuredAwardWorkflow'
import ConfiguredAwardWorkflow from './ConfiguredAwardWorkflow'
import { useStageWindow } from './workflowStage'
import { ApiError } from '../../lib/apiClient'

vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn() } }))
vi.mock('../../services/configuredAwardWorkflow', async importOriginal => ({
  ...await importOriginal<typeof import('../../services/configuredAwardWorkflow')>(),
  awardWorkflow: {
    access: vi.fn(), submit: vi.fn(), mine: vi.fn(), submissionSlots: vi.fn(), manageNominations: vi.fn(), deleteNomination: vi.fn(),
    members: vi.fn(), file: vi.fn(), fileUrl: vi.fn(), detail: vi.fn(),
    resubmit: vi.fn(), approvals: vi.fn(), decide: vi.fn(), vote: vi.fn(), myVotes: vi.fn(), candidates: vi.fn(),
    evaluations: vi.fn(), evaluate: vi.fn(), results: vi.fn(), resultDetails: vi.fn(),
  },
}))
const api = vi.mocked(awardWorkflow)
const window = { opensAt: '2020-01-01T00:00:00+08:00', closesAt: '2090-01-01T00:00:00+08:00' }
const event: AwardEvent = {
  id: 'event-A', slug: 'quality-award', entryType: 'configured', published: true, version: 3, featuredOrder: null, followed: false, canManage: true,
  definition: {
    title: { en: 'Quality award' }, organizer: 'Quality', nominationType: 'team', timezone: 'Asia/Shanghai', poolMode: 'separate',
    tracks: [{ id: 'quality', name: { en: 'Quality' } }], votingByType: { team: { scope: 'track', limit: 3, allowWithdrawal: true } },
    windows: { nomination: window, resubmission: window, approval: window, voting: window, scoring: window },
    forms: { team: [
      { key: 'project_name', type: 'text', label: 'Project name', required: true },
      { key: 'members', type: 'members', label: 'Core members', required: false },
      { key: 'file', type: 'attachment', label: 'Evidence', required: false },
    ] },
  },
}
const nomination: EventNomination = {
  id: 'nom-2', nominationType: 'team', trackId: 'quality', title: 'Prototype', answers: { project_name: 'Prototype' },
  submitterId: 'user-1', submitterName: 'Nominee', hodId: 'hod-1', status: 'pending', revision: 2, department: 'Quality',
  history: [], createdAt: '2026-01-01T08:00:00Z', updatedAt: '2026-01-02T08:00:00Z',
}
const candidate: Candidate = { id: nomination.id, title: nomination.title, trackId: 'quality', nominationType: 'team', department: 'Quality', voted: false }
const fullAccess = { canNominate: true, canApprove: true, canScore: true, canVote: true, canManage: true }

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
  api.access.mockResolvedValue(fullAccess)
  api.submissionSlots.mockResolvedValue([])
})
function open(section: string, selectedEvent = event, userId = 'user-1') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/start']}>
    <Routes>
      <Route path="/start" element={<ConfiguredAwardWorkflow section={section} event={selectedEvent} userId={userId} locale="en" />} />
      <Route path="/award-events/e/:slug/mine" element={<h2>Submitted nominations</h2>} />
    </Routes>
  </MemoryRouter></QueryClientProvider>, { wrapper: MantineProvider })
}
const click = (label: string) => fireEvent.click(screen.getByRole('button', { name: label }))

it('previews member and uploaded file names, then submits the scoped track and IDs only after confirmation', async () => {
  api.members.mockResolvedValue([{ profileId: 'p-2', name: 'Core member', department: 'Quality' }])
  api.file.mockResolvedValue({ id: 'f-2', name: 'evidence.pdf' })
  api.fileUrl.mockResolvedValue({ url: '/signed-evidence' })
  api.submit.mockResolvedValue(nomination)
  open('nominate')
  fireEvent.change(await screen.findByLabelText('Project name *'), { target: { value: 'New prototype' } })
  fireEvent.change(screen.getByLabelText('Find an event member'), { target: { value: 'Core' } })
  fireEvent.click(await screen.findByRole('button', { name: /Core member/ }))
  expect(api.members).toHaveBeenCalledWith('quality-award', 'Core')
  const file = new File(['test'], 'evidence.pdf', { type: 'application/pdf' })
  fireEvent.change(screen.getByLabelText('Evidence'), { target: { files: [file] } })
  await screen.findByText('evidence.pdf')
  expect(api.file).toHaveBeenCalledWith('quality-award', 'team', 'file', file, undefined)
  expect(api.fileUrl).not.toHaveBeenCalled()
  click('Preview attachment')
  expect(await screen.findByTitle('PDF preview: evidence.pdf')).toHaveAttribute('src', '/signed-evidence')
  expect(screen.getByRole('link', { name: 'Download evidence.pdf' })).toHaveAttribute('download', 'evidence.pdf')
  click('Review nomination')
  expect(screen.getByText('Core member')).toBeVisible()
  click('Preview attachment')
  expect(await screen.findByTitle('PDF preview: evidence.pdf')).toBeVisible()
  expect(api.submit).not.toHaveBeenCalled()
  click('Confirm and submit')
  expect(await screen.findByRole('heading', { name: 'Submitted nominations' })).toBeVisible()
  expect(api.submit).toHaveBeenCalledWith('quality-award', {
    title: 'New prototype', nominationType: 'team', trackId: 'quality', answers: { project_name: 'New prototype', members: ['p-2'], file: 'f-2' },
  })
})

it('shows uploaded images immediately in the nomination form and its submission preview', async () => {
  const withPhoto = { ...event, definition: { ...event.definition, forms: { team: [...event.definition.forms.team!,
    { key: 'photo', type: 'image' as const, label: 'Photo', required: true }] } } }
  api.file.mockResolvedValue({ id: 'photo-id', name: 'team.jpg' })
  api.fileUrl.mockResolvedValue({ url: '/signed-photo' })
  open('nominate', withPhoto)
  fireEvent.change(await screen.findByLabelText('Project name *'), { target: { value: 'New prototype' } })
  fireEvent.change(screen.getByLabelText('Photo *'), { target: { files: [new File(['test'], 'team.jpg', { type: 'image/jpeg' })] } })
  expect(await screen.findByRole('img', { name: 'team.jpg' })).toHaveAttribute('src', '/signed-photo')
  click('Review nomination')
  expect(await screen.findByRole('img', { name: 'team.jpg' })).toHaveAttribute('src', '/signed-photo')
  expect(api.fileUrl).toHaveBeenCalledWith(event.slug, 'photo-id')
  expect(api.submit).not.toHaveBeenCalled()
})

it('restores a saved draft only for the same event and employee', async () => {
  let view = open('nominate')
  fireEvent.change(await screen.findByLabelText('Project name *'), { target: { value: 'Local draft' } })
  click('Save draft')
  view.unmount()
  view = open('nominate', { ...event, id: 'event-B', slug: 'other-event' })
  await screen.findByLabelText('Project name *')
  expect(screen.queryByRole('button', { name: 'Restore draft' })).not.toBeInTheDocument()
  view.unmount()
  view = open('nominate', event, 'other-user')
  await screen.findByLabelText('Project name *')
  expect(screen.queryByRole('button', { name: 'Restore draft' })).not.toBeInTheDocument()
  view.unmount()
  open('nominate')
  fireEvent.click(await screen.findByRole('button', { name: 'Restore draft' }))
  expect(screen.getByLabelText('Project name *')).toHaveValue('Local draft')
})

it('shows only the submitted notice and My Nominations link for the occupied type', async () => {
  const both = { ...event, definition: { ...event.definition, nominationType: 'both' as const } }
  api.submissionSlots.mockResolvedValue([{ nominationType: 'team', deleted: false }])
  localStorage.setItem(JSON.stringify(['award-nomination', 'user-1', event.id, event.version, 'team', undefined, undefined]), '{}')
  open('nominate', both)
  expect(await screen.findByLabelText('Nomination title')).toBeVisible()
  click('Team')
  expect(await screen.findByText('You have already submitted a team nomination.')).toBeVisible()
  expect(screen.getByRole('link', { name: 'My Nominations' })).toHaveAttribute('href', '/award-events/e/quality-award/mine')
  expect(screen.queryByLabelText('Project name *')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Restore draft' })).not.toBeInTheDocument()
  click('Individual')
  expect(screen.getByLabelText('Nomination title')).toBeVisible()
})

it('opens a new form for the type removed by an administrator', async () => {
  const both = { ...event, definition: { ...event.definition, nominationType: 'both' as const } }
  api.submissionSlots.mockResolvedValue([{ nominationType: 'team', deleted: true }, { nominationType: 'individual', deleted: false }])
  open('nominate', both)
  expect(await screen.findByLabelText('Project name *')).toHaveValue('')
  expect(screen.getByLabelText('Project name *')).toBeVisible()
  expect(screen.queryByText(/removed by an event administrator/)).not.toBeInTheDocument()
})

it('collapses each whole nomination into its title, track and approval status', async () => {
  api.mine.mockResolvedValue([nomination, { ...nomination, id: 'second', title: 'Another project', status: 'approved' }])
  open('mine')
  const first = (await screen.findByText('Prototype', { selector: 'summary strong' })).closest('summary')!
  const second = screen.getByText('Another project', { selector: 'summary strong' }).closest('summary')!
  expect(first).toHaveTextContent('Team · Quality · Pending approval')
  expect(second).toHaveTextContent('Team · Quality · Approved')
  expect(first.parentElement).not.toHaveAttribute('open')
  expect(second.parentElement).toHaveAttribute('name', first.parentElement!.getAttribute('name'))
  fireEvent.click(first)
  expect(within(first.parentElement!).getByRole('heading', { name: 'Submitted form' })).toBeVisible()
  expect(within(first.parentElement!).getByText('Project name')).toBeVisible()
  expect(within(first.parentElement!).getByText('Evidence')).toBeVisible()
  fireEvent.click(first)
  expect(within(first.parentElement!).getByText('Project name')).not.toBeVisible()
})

it('confirms the chosen nomination before deleting it and shows its retained audit entry', async () => {
  const row = { ...candidate, submitterName: 'Submitter', status: 'approved' as const, deleted: false, deleteBy: null }
  api.manageNominations.mockResolvedValueOnce([row]).mockResolvedValue([{ ...row, deleted: true, deleteBy: 'admin@example.test' }])
  api.deleteNomination.mockResolvedValue(undefined)
  open('manage-nominations')
  fireEvent.click(await screen.findByRole('button', { name: 'Delete' }))
  const dialog = within(await screen.findByRole('dialog', { name: 'Delete nomination?' }))
  expect(dialog.getByText('Prototype')).toBeVisible()
  expect(api.deleteNomination).not.toHaveBeenCalled()
  fireEvent.click(dialog.getByRole('button', { name: 'Confirm deletion' }))
  await waitFor(() => expect(api.deleteNomination).toHaveBeenCalledWith(event.slug, candidate.id))
  expect(await screen.findByText('No matching nominations.')).toBeVisible()
  fireEvent.click(screen.getByLabelText('Show deleted nominations'))
  expect(screen.getByText('admin@example.test')).toBeVisible()
})

it('allows the owner to correct a returned version without creating a second nomination', async () => {
  api.mine.mockResolvedValue([{ ...nomination, status: 'rejected', history: [
    { status: 'pending', revision: 1, actorId: 'user-1', at: nomination.createdAt },
    { status: 'rejected', revision: 1, actorId: 'hod-1', at: nomination.updatedAt, comment: 'Attach evidence' },
  ] }])
  api.resubmit.mockResolvedValue(nomination)
  open('mine')
  fireEvent.click(await screen.findByText('Prototype', { selector: 'summary strong' }))
  const timeline = within(screen.getByRole('region', { name: 'Approval timeline' }))
  expect(timeline.getByText('In approval')).toBeVisible()
  expect(timeline.getByText('HoD comment · Attach evidence')).toBeVisible()
  expect(timeline.getByText('Submitted').nextElementSibling).toHaveAttribute('datetime', nomination.createdAt)
  fireEvent.click(await screen.findByRole('button', { name: 'Edit and resubmit' }))
  expect(screen.getByLabelText('Project name *')).toHaveValue('Prototype')
  fireEvent.change(screen.getByLabelText('Project name *'), { target: { value: 'Revised' } })
  click('Review nomination')
  click('Confirm and submit')
  await waitFor(() => expect(api.resubmit).toHaveBeenCalledWith(event.slug, 'nom-2', 2, expect.objectContaining({ title: 'Revised' })))
  expect(api.submit).not.toHaveBeenCalled()
})

it('requires a reason when returning a nomination and sends the exact reviewed revision', async () => {
  api.approvals.mockResolvedValue([{ ...nomination, canDecide: true }])
  api.decide.mockResolvedValue(undefined)
  open('approvals')
  fireEvent.change(await screen.findByLabelText('Decision'), { target: { value: 'rejected' } })
  fireEvent.click(screen.getByText('Nomination details and activity', { selector: 'summary' }))
  expect(within(screen.getByRole('region', { name: 'Approval timeline' })).getByText('In approval')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Confirm decision' })).toBeDisabled()
  fireEvent.change(screen.getByLabelText(/HoD comment/), { target: { value: 'Attach evidence' } })
  click('Confirm decision')
  await waitFor(() => expect(api.decide).toHaveBeenCalledWith(event.slug, nomination.id, 2, 'rejected', 'Attach evidence'))
})

it('shows an event manager their own nomination and hides the decision form when another approver is required', async () => {
  api.approvals.mockResolvedValue([
    { ...nomination, canDecide: false },
    { ...nomination, id: 'nom-3', title: 'Another nomination', submitterId: 'user-2', canDecide: true },
  ])
  open('approvals')
  const cards = await screen.findAllByRole('article')
  expect(within(cards[0]).getByRole('heading', { name: 'Prototype' })).toBeVisible()
  expect(within(cards[0]).getByText('A different approver must review your nomination.')).toBeVisible()
  expect(within(cards[0]).queryByRole('button', { name: 'Confirm decision' })).not.toBeInTheDocument()
  expect(within(cards[1]).getByRole('button', { name: 'Confirm decision' })).toBeEnabled()
})

it('refreshes the recorded vote after casting and withdrawing without modifying a legacy campaign', async () => {
  let voted = false
  api.candidates.mockImplementation(async () => [{ ...candidate, voted }])
  api.vote.mockImplementation(async (_slug, _id, withdraw) => { voted = !withdraw })
  api.myVotes.mockImplementation(async () => voted ? [{ ...candidate, voted }] : [])
  open('browse')
  fireEvent.click(await screen.findByRole('button', { name: 'Vote' }))
  await screen.findByRole('button', { name: 'Withdraw vote' })
  click('My voting records')
  fireEvent.click(await screen.findByRole('button', { name: 'Withdraw vote' }))
  await screen.findByText('No entries match these filters.')
  expect(api.myVotes).toHaveBeenCalledWith(event.slug)
  expect(api.vote.mock.calls).toEqual([[event.slug, candidate.id, false], [event.slug, candidate.id, true]])
})

it('groups candidates by track and filters nominations by name and department', async () => {
  const twoTracks = { ...event, definition: { ...event.definition,
    tracks: [...event.definition.tracks, { id: 'delivery', name: { en: 'Delivery' } }] } }
  api.candidates.mockResolvedValue([candidate, { ...candidate, id: 'second', title: 'Release B', department: 'Engineering', trackId: 'delivery' }])
  open('browse', twoTracks)
  await screen.findByRole('heading', { name: 'Release B' })
  click('Quality 1')
  expect(screen.queryByRole('heading', { name: 'Release B' })).not.toBeInTheDocument()
  click('All nominees 2')
  fireEvent.change(screen.getByLabelText('Department'), { target: { value: 'Engineering' } })
  expect(screen.queryByRole('heading', { name: 'Prototype' })).not.toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Search nominations'), { target: { value: 'unknown' } })
  expect(screen.getByText('No entries match these filters.')).toBeVisible()
  expect(api.vote).not.toHaveBeenCalled()
})

it('switches vote quotas and records when two events share a track and candidate ID', async () => {
  const second: AwardEvent = { ...event, id: 'event-B', slug: 'second-quality-award', definition: {
    ...event.definition, votingByType: { team: { scope: 'track', limit: 1, allowWithdrawal: false } },
  } }
  const votes = new Set([event.slug])
  api.candidates.mockImplementation(async slug => [{ ...candidate, voted: votes.has(slug) }])
  api.myVotes.mockImplementation(async slug => votes.has(slug) ? [{ ...candidate, voted: true }] : [])
  api.vote.mockImplementation(async slug => { votes.add(slug) })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  const page = (current: AwardEvent) => <QueryClientProvider client={client}><MemoryRouter>
    <ConfiguredAwardWorkflow section="browse" event={current} userId="user-1" locale="en" />
  </MemoryRouter></QueryClientProvider>

  const view = render(page(event), { wrapper: MantineProvider })
  expect(await screen.findByText('Votes used in this pool: 1 / 3')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Withdraw vote' })).toBeEnabled()
  view.rerender(page(second))
  expect(await screen.findByText('Votes used in this pool: 0 / 1')).toBeVisible()
  click('My voting records')
  expect(await screen.findByText('No entries match these filters.')).toBeVisible()
  click('View candidates')
  click('Vote')
  expect(await screen.findByText('Votes used in this pool: 1 / 1')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Voted' })).toBeDisabled()
  expect(api.vote.mock.calls).toEqual([[second.slug, candidate.id, false]])
  view.rerender(page(event))
  expect(await screen.findByText('Votes used in this pool: 1 / 3')).toBeVisible()
  click('My voting records')
  expect(await screen.findByRole('button', { name: 'Withdraw vote' })).toBeEnabled()
  expect(api.myVotes.mock.calls).toEqual([[second.slug], [event.slug]])
})

it('opens only the selected nomination in a dialog and requests its attachment on demand without casting a vote', async () => {
  api.candidates.mockResolvedValue([{ ...candidate, id: 'other', title: 'Another project' }, candidate])
  api.detail.mockResolvedValue({ ...nomination, status: 'approved', answers: { members: ['p-2'], file: 'f-2' },
    memberNames: { 'p-2': 'Core member' }, fileNames: { 'f-2': 'support.pdf' } })
  api.fileUrl.mockResolvedValue({ url: '/signed-test-url' })
  open('browse')
  const card = (await screen.findByRole('heading', { name: candidate.title })).closest('article')!
  const details = within(card).getByRole('button', { name: 'View details' })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(api.detail).not.toHaveBeenCalled()
  fireEvent.click(details)
  const dialog = within(await screen.findByRole('dialog', { name: candidate.title }))
  expect(await dialog.findByText('Core member')).toBeVisible()
  expect(within(card).queryByText('Core member')).not.toBeInTheDocument()
  expect(api.detail).toHaveBeenCalledTimes(1)
  expect(api.detail).toHaveBeenCalledWith(event.slug, candidate.id)
  expect(api.fileUrl).not.toHaveBeenCalled()
  fireEvent.click(dialog.getByRole('button', { name: 'Preview attachment' }))
  const download = await dialog.findByRole('link', { name: 'Download support.pdf' })
  expect(download).toHaveAttribute('href', '/signed-test-url')
  expect(download).toHaveAttribute('download', 'support.pdf')
  expect(dialog.getByTitle('PDF preview: support.pdf')).toHaveAttribute('src', '/signed-test-url')
  expect(api.fileUrl).toHaveBeenCalledWith(event.slug, 'f-2')
  fireEvent.click(dialog.getByRole('button', { name: 'Close details' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(api.vote).not.toHaveBeenCalled()
})

it('previews the visible candidate using the image and summary configured for its nomination type', async () => {
  let showCard: () => void = () => { throw new Error('The card has no visibility observer') }
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) {
      showCard = () => callback([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
    }
    observe() {}
    disconnect() {}
  })
  try {
    const pilot: AwardEvent = { ...event, definition: { ...event.definition, nominationType: 'individual',
      forms: { individual: [
        { key: 'portrait', type: 'image', label: 'Portrait', required: false },
        { key: 'impact', type: 'richText', label: 'Impact statement', required: false },
      ] } } }
    api.candidates.mockResolvedValue([{ ...candidate, nominationType: 'individual', voted: true }])
    api.detail.mockResolvedValue({ ...nomination, nominationType: 'individual', answers: { portrait: 'photo-1', impact: 'Reduced rework on two lines.' } })
    api.fileUrl.mockResolvedValue({ url: '/signed-photo' })
    open('browse', pilot)
    const card = await screen.findByRole('article')
    expect(within(card).getByText('Quality', { selector: '.candidate-track' })).toBeVisible()
    expect(within(card).getByText('Voted', { selector: '.candidate-voted' })).toBeVisible()
    expect(api.detail).not.toHaveBeenCalled()
    act(() => showCard())
    expect(await within(card).findByText('Reduced rework on two lines.')).toBeVisible()
    await waitFor(() => expect(card.querySelector('img')).toHaveAttribute('src', '/signed-photo'))
    expect(api.fileUrl).toHaveBeenCalledWith(event.slug, 'photo-1')
    fireEvent.error(card.querySelector('img')!)
    expect(card.querySelector('img')).toBeNull()
  } finally { vi.unstubAllGlobals() }
})

const memberClosed = { ...event, canManage: false, definition: { ...event.definition,
  windows: { voting: { ...window, closesAt: '2020-01-02T00:00:00Z' } } } }
const closedNotice = 'Voting Section is closed at 2 Jan 2020, 08:00 (Asia/Shanghai).'

it('guards direct links before fetching voting data and enforces score permission independently', async () => {
  api.candidates.mockResolvedValue([candidate])
  api.access.mockResolvedValue({ ...fullAccess, canScore: false, canManage: false })
  const view = open('browse', memberClosed)
  expect(await screen.findByText(closedNotice)).toBeVisible()
  expect(notifications.show).toHaveBeenCalledWith(expect.objectContaining({ message: closedNotice, position: 'bottom-right' }))
  expect(api.candidates).not.toHaveBeenCalled()
  view.unmount()
  open('scoring')
  expect(await screen.findByText(/does not have this permission/)).toBeVisible()
  expect(api.evaluations).not.toHaveBeenCalled()
})

it('keeps voting history accessible and explains the deadline on withdrawal', async () => {
  api.myVotes.mockResolvedValue([{ ...candidate, voted: true }])
  open('records', memberClosed)
  fireEvent.click(await screen.findByRole('button', { name: 'Withdraw vote' }))
  expect(notifications.show).toHaveBeenCalledWith(expect.objectContaining({ message: closedNotice }))
  expect(api.vote).not.toHaveBeenCalled()
})

it('keeps returned nominations readable and guards resubmission independently', async () => {
  api.mine.mockResolvedValue([{ ...nomination, status: 'rejected' }])
  open('mine', memberClosed)
  fireEvent.click(await screen.findByText('Prototype', { selector: 'summary strong' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Edit and resubmit' }))
  expect(notifications.show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Resubmission is coming soon.' }))
  expect(screen.queryByLabelText('Project name *')).toBeNull()
})

it('allows an eligible event administrator through a closed stage', async () => {
  api.candidates.mockResolvedValue([candidate])
  open('browse', { ...memberClosed, canManage: true })
  fireEvent.click(await screen.findByRole('button', { name: 'Vote' }))
  await waitFor(() => expect(api.vote).toHaveBeenCalledWith(event.slug, candidate.id, false))
})

it('shows the authoritative deadline when the server clock crosses it first', async () => {
  api.candidates.mockResolvedValue([candidate])
  api.vote.mockRejectedValue(new ApiError(409, 'Award stage unavailable', closedNotice))
  open('browse', { ...event, canManage: false })
  fireEvent.click(await screen.findByRole('button', { name: 'Vote' }))
  await waitFor(() => expect(notifications.show).toHaveBeenCalledWith(expect.objectContaining({ message: closedNotice, position: 'bottom-right' })))
})

it('enables and closes a stage on a page that stays open across both Beijing-time boundaries', () => {
  vi.useFakeTimers()
  const opensAt = '2027-04-01T09:00:00+08:00'
  const closesAt = '2027-04-01T09:00:05+08:00'
  vi.setSystemTime(Date.parse(opensAt) - 1000)
  try {
    const timed = { ...event, canManage: false, definition: { ...event.definition, windows: { voting: { opensAt, closesAt } } } }
    const hook = renderHook(() => useStageWindow(timed, 'voting'))
    expect(hook.result.current).toEqual({ open: false, reason: 'Voting is coming soon.' })
    act(() => { vi.advanceTimersByTime(1000) })
    expect(hook.result.current.open).toBe(true)
    act(() => { vi.advanceTimersByTime(5000) })
    expect(hook.result.current).toEqual({ open: false, reason: 'Voting Section is closed at 1 Apr 2027, 09:00:05 (Asia/Shanghai).' })
    hook.unmount()
  } finally { vi.useRealTimers() }
})

it('scores against the event rubric and shows committee rank and votes as separate results', async () => {
  const sheet: Evaluation = { candidate, criteria: [{ label: 'Impact', weight: 60 }, { label: 'Quality', weight: 40 }], scores: null, comment: null, weightedTotal: null }
  api.evaluations.mockResolvedValue([sheet])
  api.evaluate.mockResolvedValue(undefined)
  api.results.mockResolvedValue([{ ...candidate, rank: 1, averageScore: 8.4, scoreCount: 2, voteCount: 4 }])
  api.resultDetails.mockResolvedValue({ criteria: sheet.criteria, evaluations: [
    { scorerId: 'judge-1', scorerName: 'Reviewer A', scores: [8, 9], weightedTotal: 8.4, comment: 'Verified' },
  ] })
  const view = open('scoring')
  expect(await screen.findByRole('button', { name: 'Submit rating' })).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Impact · 60%'), { target: { value: '8' } })
  fireEvent.change(screen.getByLabelText('Quality · 40%'), { target: { value: '9' } })
  expect(screen.getByText('Weighted total · 8.40')).toBeVisible()
  fireEvent.change(screen.getByLabelText('Comments'), { target: { value: 'Verified' } })
  click('Submit rating')
  await waitFor(() => expect(api.evaluate).toHaveBeenCalledWith(event.slug, candidate.id, [8, 9], 'Verified'))
  view.unmount()
  open('results')
  const table = await screen.findByRole('table')
  expect(within(table).getByRole('columnheader', { name: 'Rank' })).toBeVisible()
  const result = within(table).getByRole('row', { name: /Prototype/ })
  expect(within(result).getAllByRole('cell').map(cell => cell.textContent)).toEqual(['1', 'Prototype', 'Team · Quality', '8.40', '2', '4'])
  expect(api.resultDetails).not.toHaveBeenCalled()
  click('Prototype')
  const breakdown = within(await screen.findByRole('table', { name: 'Score details' }))
  expect(breakdown.getByRole('columnheader', { name: 'Quality · 40%' })).toBeVisible()
  expect(breakdown.getByRole('row', { name: /Reviewer A 8 9 8.40 Verified/ })).toBeVisible()
  expect(api.resultDetails).toHaveBeenCalledWith(event.slug, candidate.id)
})

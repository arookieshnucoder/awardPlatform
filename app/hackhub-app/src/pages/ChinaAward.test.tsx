import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MantineProvider } from '@mantine/core'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { notifications } from '@mantine/notifications'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { awardDirectory, type AwardEvent } from '../services/awardDirectoryService'
import { awardWorkflow } from '../services/configuredAwardWorkflow'
import { useAuthStore } from '../store/authStore'
import ChinaAward from './ChinaAward'

vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn() } }))
vi.mock('../services/awardDirectoryService', () => ({
  awardDirectory: { get: vi.fn(), list: vi.fn(), highlights: vi.fn(), follow: vi.fn(), deleteDraft: vi.fn(), creationAccess: vi.fn() },
}))
vi.mock('../services/configuredAwardWorkflow', async (importOriginal) => ({
  ...await importOriginal<typeof import('../services/configuredAwardWorkflow')>(),
  awardWorkflow: { access: vi.fn(), mine: vi.fn() },
}))
vi.mock('../components/ChinaAward/AwardEditor', () => ({
  AwardEditor: () => <h2>Create a draft</h2>,
}))

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn())
  localStorage.removeItem('china-award-language')
  vi.resetAllMocks()
  vi.mocked(awardWorkflow.access).mockResolvedValue({ canNominate: false, canApprove: false, canVote: false, canScore: false, canManage: false })
  vi.mocked(awardWorkflow.mine).mockResolvedValue([])
  vi.mocked(awardDirectory.list).mockResolvedValue(awardPage([]))
  vi.mocked(awardDirectory.highlights).mockResolvedValue({ featured: [], upcoming: [] })
  vi.mocked(awardDirectory.creationAccess).mockResolvedValue({ canCreate: false })
  useAuthStore.setState({ user: { id: 'employee', name: 'Employee', email: 'employee@example.test', role: 'participant', skills: [] } })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); useAuthStore.setState({ user: null }) })

function open(path: string) {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<MantineProvider env="test"><QueryClientProvider client={cache}><MemoryRouter initialEntries={[path]}>
    <ChinaAward /></MemoryRouter></QueryClientProvider></MantineProvider>)
}

function awardPage(content: AwardEvent[], page = 0, total = content.length) {
  return { content, page, pageSize: 12, total }
}

it('lets a listed employee create their first award from the homepage', async () => {
  vi.mocked(awardDirectory.creationAccess).mockResolvedValue({ canCreate: true })
  open('/')
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }))
  expect(screen.getByRole('link', { name: 'Organized Events' })).toHaveAttribute('href', '/award-events/organized')
  fireEvent.click(await screen.findByRole('link', { name: '+ Create event' }))
  expect(await screen.findByRole('heading', { name: 'Create a draft' })).toBeInTheDocument()
})

it.each(['/', '/award-events', '/award-events/organized'])('hides event creation for an unlisted user at %s', async path => {
  open(path)
  expect(await screen.findByText('No matching events.')).toBeVisible()
  expect(screen.queryByRole('link', { name: '+ Create event' })).not.toBeInTheDocument()
})

it('blocks direct creation for an unlisted user while keeping Organized Events available', async () => {
  open('/award-events/manage')
  expect(await screen.findByRole('heading', { name: 'Organized Events' })).toBeVisible()
  expect(screen.queryByRole('heading', { name: 'Create a draft' })).not.toBeInTheDocument()
})

it('keeps the navigation, language switch and accessible menu in the same platform banner', () => {
  open('/award-events/help')
  const header = within(screen.getByRole('banner'))
  expect(header.getByRole('link', { name: 'Bosch China Award' })).toHaveAttribute('href', '/')
  expect(header.getByRole('navigation', { name: 'Event navigation' })).toContainElement(header.getByRole('link', { name: 'Help' }))
  fireEvent.click(header.getByRole('button', { name: '切换到中文' }))
  const menu = header.getByRole('button', { name: '菜单' })
  fireEvent.click(menu)
  expect(menu).toHaveAttribute('aria-expanded', 'true')
  expect(header.getByRole('link', { name: '我关注的活动' })).toBeVisible()
  fireEvent.keyDown(menu, { key: 'Escape' })
  expect(menu).toHaveAttribute('aria-expanded', 'false')
})

const event: AwardEvent = {
  id: 'quality', slug: 'quality', entryType: 'configured', featuredOrder: null, version: 1,
  published: false, followed: false, canManage: false,
  definition: {
    title: { en: 'Quality award' }, organizer: 'Quality', nominationType: 'team',
    tracks: [{ id: 'process', name: { en: 'Process' }, description: { en: '', zh: '表彰改善流程的团队。' } }],
    timezone: 'Asia/Shanghai', windows: {}, poolMode: 'separate', forms: {},
  },
}

const published: AwardEvent = { ...event, published: true }

it('lets an unlisted owner edit an existing draft', async () => {
  vi.mocked(awardDirectory.get).mockResolvedValue({ ...event, canManage: true })
  open('/award-events/manage?edit=quality')
  expect(await screen.findByRole('heading', { name: 'Create a draft' })).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: '+ Create event' })).not.toBeInTheDocument()
})

it('displays prize photos in the overview even when there is no prize description', async () => {
  const url = 'https://storage.example.test/prize.jpg'
  vi.mocked(awardDirectory.get).mockResolvedValue({ ...published, prizeImageUrls: [url] })
  open('/award-events/e/quality')
  const heading = await screen.findByRole('heading', { name: 'Prize' })
  const gallery = within(heading.closest('section')!).getByRole('list', { name: 'Prize photos' })
  expect(within(gallery).getByRole('img', { name: 'Prize photo 1' })).toHaveAttribute('src', url)
  expect(within(gallery).getByRole('link')).toHaveAttribute('href', url)
})

it('shows the saved contacts at the bottom of the activity overview as email links', async () => {
  vi.mocked(awardDirectory.get).mockResolvedValue({ ...published, definition: { ...published.definition,
    prizes: { en: 'Team trophy' },
    contacts: { coordinatorEmail: 'coordinator+awards@example.test', departmentEmail: 'department@example.test' },
  } })
  open('/award-events/e/quality')
  const heading = await screen.findByRole('heading', { name: 'Event Contacts' })
  const contacts = within(heading.closest('section')!)
  expect(heading.closest('section')).toBe(heading.closest('.event-content')?.lastElementChild)
  expect(contacts.getByRole('link', { name: 'coordinator+awards@example.test' })).toHaveAttribute('href', 'mailto:coordinator%2Bawards@example.test')
  expect(contacts.getByRole('link', { name: 'department@example.test' })).toHaveAttribute('href', 'mailto:department@example.test')
})

it('requires confirmation before deleting a draft, then returns to Organized Events', async () => {
  const draft = { ...event, canManage: true, version: 2 }
  vi.mocked(awardDirectory.get).mockResolvedValue(draft)
  vi.mocked(awardDirectory.deleteDraft).mockResolvedValue(undefined)
  open('/award-events/e/quality')
  const remove = await screen.findByRole('button', { name: 'Delete draft' })
  fireEvent.click(remove)
  const confirmation = () => within(screen.getByRole('dialog', { name: 'Delete event draft?' }))
  fireEvent.click(confirmation().getByRole('button', { name: 'Cancel' }))
  expect(awardDirectory.deleteDraft).not.toHaveBeenCalled()
  fireEvent.click(remove)
  fireEvent.click(confirmation().getByRole('button', { name: 'Confirm deletion' }))
  await screen.findByRole('heading', { name: 'Organized Events' })
  expect(awardDirectory.deleteDraft).toHaveBeenCalledWith(draft)
})

it('keeps header and detail actions on the overview and shows a stage-specific bottom-right notice', async () => {
  vi.mocked(awardDirectory.get).mockResolvedValue(published)
  vi.mocked(awardWorkflow.access).mockResolvedValue({ canNominate: true, canApprove: true, canVote: true, canScore: true, canManage: false })
  open('/award-events/e/quality')
  const header = within(screen.getByRole('banner'))
  await screen.findByRole('link', { name: 'Start Your Nomination' })
  expect(screen.queryByRole('button', { name: 'Delete draft' })).not.toBeInTheDocument()
  const checks = [
    [header.getByRole('link', { name: 'Nomination' }), 'Nomination'],
    [header.getByRole('link', { name: 'Browse & Vote' }), 'Voting'],
    [screen.getByRole('link', { name: 'Start Your Nomination' }), 'Nomination'],
    [screen.getByRole('link', { name: 'Manager Approval' }), 'HoD Approval'],
    [screen.getByRole('link', { name: 'Committee Scoring' }), 'Committee Scoring'],
  ] as const
  for (const [link, title] of checks) {
    fireEvent.click(link)
    expect(notifications.show).toHaveBeenLastCalledWith(expect.objectContaining({ position: 'bottom-right', message: title + ' is coming soon.' }))
    expect(screen.getByRole('heading', { name: 'Award tracks' })).toBeVisible()
  }
})

it('uses the current voter’s workflow permissions even if the event record still shows administrator access', async () => {
  vi.mocked(awardDirectory.get).mockResolvedValue({ ...published, canManage: true })
  vi.mocked(awardWorkflow.access).mockResolvedValue({ canNominate: true, canApprove: false, canVote: true, canScore: false, canManage: false })
  open('/award-events/e/quality')

  const header = within(screen.getByRole('banner'))
  await screen.findByRole('link', { name: 'Start Your Nomination' })
  expect(header.getByRole('link', { name: 'Browse & Vote' })).toBeVisible()
  expect(screen.queryByRole('link', { name: 'My Voting Records' })).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'People & Permissions' })).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Manage Nominations' })).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Committee Scoring' })).not.toBeInTheDocument()
})

it('blocks direct management URLs for a HoD who has no event administrator permission', async () => {
  vi.mocked(awardDirectory.get).mockResolvedValue({ ...published, canManage: true })
  vi.mocked(awardWorkflow.access).mockResolvedValue({ canNominate: false, canApprove: true, canVote: false, canScore: false, canManage: false })
  open('/award-events/e/quality/people')

  expect(await screen.findByRole('alert')).toHaveTextContent('Event administrator access is required.')
  const header = within(screen.getByRole('banner'))
  expect(header.queryByRole('link', { name: 'Nomination' })).not.toBeInTheDocument()
  expect(header.queryByRole('link', { name: 'Browse & Vote' })).not.toBeInTheDocument()
})

it('shows HoD review and scoring without nomination, voting or committee ranking grants', async () => {
  vi.mocked(awardDirectory.get).mockResolvedValue(published)
  vi.mocked(awardWorkflow.access).mockResolvedValue({ canNominate: false, canApprove: true, canVote: false, canScore: true, canManage: false, canViewResults: false })
  open('/award-events/e/quality')

  expect(await screen.findByRole('link', { name: 'Manager Approval' })).toBeVisible()
  expect(screen.getByRole('link', { name: 'Committee Scoring' })).toBeVisible()
  expect(screen.queryByRole('link', { name: 'Start Your Nomination' })).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'My Nominations' })).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Browse & Vote' })).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Scores & Rankings' })).not.toBeInTheDocument()
})

it.each([[true, 'Scores & Rankings'], [false, 'Voting Results']] as const)(
  'shows results in the event navigation only for admins with scoringEnabled=%s', async (scoringEnabled, label) => {
    vi.mocked(awardDirectory.get).mockResolvedValue({ ...published, definition: { ...published.definition, scoringEnabled } })
    const member = { canNominate: false, canApprove: false, canVote: true, canScore: scoringEnabled, canManage: false, canViewResults: true }
    vi.mocked(awardWorkflow.access).mockResolvedValue(member)
    open('/award-events/e/quality')
    expect((await screen.findAllByRole('link', { name: 'Browse & Vote' }))[0]).toBeVisible()
    expect(screen.queryByRole('link', { name: label })).not.toBeInTheDocument()
    if (scoringEnabled) expect(screen.getByRole('link', { name: 'Committee Scoring' })).toBeVisible()
    cleanup()
    vi.mocked(awardWorkflow.access).mockResolvedValue({ ...member, canManage: true })
    open('/award-events/e/quality')
    expect(await screen.findByRole('link', { name: label })).toBeVisible()
  },
)

const legacy: AwardEvent = {
  ...published, id: 'bd', slug: 'bdcn-digital-pioneer-2026', entryType: 'legacy', featuredOrder: 1,
  definition: { ...event.definition, title: { en: 'BD Pioneer' } },
}

it('keeps the homepage reel independent of the paginated directory filters', async () => {
  vi.mocked(awardDirectory.list).mockImplementation(async (_view, page, _status, search) =>
    awardPage(search ? [] : [legacy, published], page))
  vi.mocked(awardDirectory.highlights).mockResolvedValue({ featured: [legacy, published], upcoming: [] })
  open('/')
  expect(await screen.findByRole('button', { name: 'Show BD Pioneer' })).toBeInTheDocument()
  const unfeatured = screen.getByRole('button', { name: 'Show Quality award' })
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'no matching event' } })
  expect(await screen.findByText('No matching events.')).toBeVisible()
  fireEvent.click(unfeatured)
  expect(screen.getByRole('link', { name: 'Quality award' })).toHaveAttribute('href', '/award-events/e/quality')
})

it('requests one page at a time and sends filters to the server from the first page', async () => {
  const first = Array.from({ length: 12 }, (_, index) => ({ ...published, id: 'public-' + index, slug: 'public-' + index,
    definition: { ...published.definition, title: { en: 'Award ' + (index + 1) } } }))
  vi.mocked(awardDirectory.list).mockImplementation(async (_view, page, status, search) =>
    status === 'upcoming' || search ? awardPage([published], page)
      : awardPage(page === 0 ? first : [published], page, 13))
  open('/')
  const directory = within(screen.getByRole('region', { name: 'Award Events' }))
  await directory.findByRole('heading', { name: 'Award 1' })
  expect(directory.getAllByRole('article')).toHaveLength(12)
  fireEvent.click(directory.getByRole('button', { name: 'Next' }))
  expect(await directory.findByText('Page 2 of 2')).toBeVisible()
  expect(directory.getAllByRole('article')).toHaveLength(1)
  expect(awardDirectory.list).toHaveBeenLastCalledWith('all', 1, 'all', '')
  fireEvent.change(directory.getByLabelText('Filter by event status'), { target: { value: 'upcoming' } })
  await waitFor(() => expect(awardDirectory.list).toHaveBeenLastCalledWith('all', 0, 'upcoming', ''))
  fireEvent.change(directory.getByRole('searchbox'), { target: { value: '  Process  ' } })
  await waitFor(() => expect(awardDirectory.list).toHaveBeenLastCalledWith('all', 0, 'upcoming', 'Process'))
})

it.each(['/', '/award-events', '/award-events/organized', '/award-events/following'])(
  'opens the activity from the artwork and keeps the bookmark independent on %s', async (path) => {
    vi.mocked(awardDirectory.list).mockResolvedValue(awardPage([published, legacy]))
    vi.mocked(awardDirectory.get).mockResolvedValue(published)
    vi.mocked(awardDirectory.follow).mockResolvedValue(undefined)
    open(path)
    const title = await screen.findByRole('heading', { level: 3, name: 'Quality award' })
    const card = within(title.closest('article')!)
    const link = card.getByRole('link', { name: 'Quality award' })
    expect(link).toContainElement(card.getByText('View event →'))
    expect(link).toContainElement(card.getByText(/Quality · Team/))
    const oldCard = within(screen.getByRole('heading', { level: 3, name: 'BD Pioneer' }).closest('article')!)
    expect(oldCard.getByRole('link')).toHaveAttribute('href', '/DigitalPioneerAward')
    const bookmark = card.getByRole('button', { name: 'Follow · Quality award' })
    expect(link).not.toContainElement(bookmark)
    fireEvent.click(bookmark)
    await waitFor(() => expect(awardDirectory.follow).toHaveBeenCalledWith(published))
    expect(awardDirectory.get).not.toHaveBeenCalled()
    fireEvent.click(link.querySelector('.art')!)
    expect(await screen.findByRole('heading', { name: 'Award tracks' })).toBeInTheDocument()
    expect(awardDirectory.get).toHaveBeenCalledWith('quality')
  },
)

it('keeps another owner’s draft out of the editor when an employee follows its edit link', async () => {
  vi.mocked(awardDirectory.get).mockResolvedValue(event)
  open('/award-events/manage?edit=quality')
  expect(await screen.findByRole('heading', { name: 'Organized Events' })).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Create a draft' })).toBeNull()
})

it('shows a Chinese-only track description in the English preview', async () => {
  vi.mocked(awardDirectory.get).mockResolvedValue({ ...event, canManage: true })
  open('/award-events/e/quality')
  expect(await screen.findByText('表彰改善流程的团队。')).toBeInTheDocument()
  const timeline = within(screen.getByRole('region', { name: 'Timeline' }))
  expect(timeline.getByText('Event dates have not been set.')).toBeVisible()
  expect(timeline.getByText('Not scheduled: Nomination, Voting, Scoring')).toBeVisible()
  expect(timeline.queryByRole('listitem')).not.toBeInTheDocument()
})

it('places visible phase boundaries in chronological order using the event time zone', async () => {
  const handover = '2027-01-01T15:30:00Z'
  vi.mocked(awardDirectory.get).mockResolvedValue({ ...event, definition: {
    ...event.definition, timezone: 'Asia/Tokyo', windows: {
      voting: { opensAt: handover, closesAt: '2027-01-02T15:30:00Z' },
      nomination: { opensAt: '2026-12-01T15:30:00Z', closesAt: handover },
    },
  } })
  open('/award-events/e/quality#timeline')
  const timeline = within(await screen.findByRole('region', { name: 'Timeline' }))
  const stops = timeline.getAllByRole('listitem')
  expect(stops.map(stop => stop.querySelector('strong')?.textContent)).toEqual([
    'Nomination opens', 'Nomination closes', 'Voting opens', 'Voting closes',
  ])
  expect(timeline.getByText('Asia/Tokyo')).toBeVisible()
  expect(timeline.getByText('Not scheduled: Scoring')).toBeVisible()
  expect(stops[1].querySelector('time')).toHaveAttribute('datetime', '2027-01-01T15:30:00.000Z')
  expect(stops[1].querySelector('time')).toHaveTextContent('2 Jan 2027, 00:30')
  expect(stops[2].querySelector('time')).toHaveTextContent('2 Jan 2027, 00:30')
})

it('shows only nomination, voting, and scoring milestones when all stages are scheduled', async () => {
  const window = { opensAt: '2026-12-06T10:00:00+08:00', closesAt: '2026-12-07T18:00:00+08:00' }
  vi.mocked(awardDirectory.get).mockResolvedValue({ ...published, definition: {
    ...event.definition, windows: { scoring: window, voting: window, approval: window, resubmission: window, nomination: window },
  } })
  open('/award-events/e/quality#timeline')
  const timeline = within(await screen.findByRole('region', { name: 'Timeline' }))
  const stops = timeline.getAllByRole('listitem')
  const stages = ['Nomination', 'Voting', 'Scoring']
  expect(stops.map(stop => stop.querySelector('strong')?.textContent)).toEqual([
    ...stages.map(stage => stage + ' opens'), ...stages.map(stage => stage + ' closes'),
  ])
  expect(timeline.queryByText(/not scheduled/i)).not.toBeInTheDocument()
})

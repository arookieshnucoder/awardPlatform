import { beforeEach, expect, it, vi } from 'vitest'
import { act, render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { Leaderboard } from './Leaderboard'
import type { HackathonEvent } from '../contexts/RealtimeContext'

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
const mocks = vi.hoisted(() => ({
  user: { id: 'manager', role: 'admin' }, getAllScores: vi.fn(),
  confirmPool: vi.fn(), getScoreSummary: vi.fn(), getHackathon: vi.fn(), getProfile: vi.fn(), getCriteria: vi.fn(), subscribe: vi.fn(), unsubscribe: vi.fn(), connected: true,
}))
vi.mock('../hooks/useRealtime', () => ({ useRealtime: () => ({
  isConnected: mocks.connected, subscribeToHackathonUpdates: mocks.subscribe,
}) }))
vi.mock('../store/authStore', () => ({ useAuthStore: () => ({ user: mocks.user }) }))
vi.mock('../services/hackathonService', () => ({ HackathonService: { getHackathon: mocks.getHackathon } }))
vi.mock('../services/ideaService', () => ({ IdeaService: { getIdeas: async () => ({ content: [
  { id: 'value', title: 'Value nominee', category: 'Digital Transformation', tags: [] },
  { id: 'innovation', title: 'Innovation nominee', category: 'Innovation Breakthrough', tags: [] },
  { id: 'collaboration', title: 'Collaboration nominee', category: 'Collaboration to Win', tags: [] },
  { id: 'tie', title: 'Tied nominee', category: 'Customer Values', tags: [] },
  { id: 'unscored', title: 'Unscored nominee', category: 'Customer Values', tags: [] },
  { id: 'team', title: 'Team initiative', category: 'Collaboration to Win', tags: [],
    projectAttachments: [{ type: 'nomination', nominationType: 'team', name: 'Example Lead', nomineeOrgCode: 'BD/DEV-ONE' }] },
  { id: 'team-customer-low', title: 'Customer Team A', category: 'Customer Values', tags: [], teamId: 'customer-low' },
  { id: 'team-customer-high', title: 'Customer Team B', category: 'Customer Values', tags: [], teamId: 'customer-high' },
  { id: 'team-innovation', title: 'Innovation Team', category: 'Innovation Breakthrough', tags: [], teamId: 'innovation-team' },
  { id: 'team-collaboration-unscored', title: 'Unscored Team', category: 'Collaboration to Win', tags: [], teamId: 'unscored-team' },
], totalPages: 1 }) } }))
vi.mock('../services/judgingService', () => ({ JudgingService: {
  confirmScoringPool: mocks.confirmPool,
  getScoringPools: async () => [{ pool: 'Individual', places: 5, nominationIds: ['value', 'innovation', 'collaboration', 'tie', 'unscored'] }, { pool: 'Collaboration to Win', places: 2, nominationIds: ['team'] }],
  getAllScores: mocks.getAllScores,
  getJudges: async () => [{ userId: 'judge-1', name: 'Completed Judge' }, { userId: 'judge-2', name: 'Partial Judge' }],
  getScoreSummary: mocks.getScoreSummary,
} }))
vi.mock('../services/profileService', () => ({ ProfileService: { getProfile: mocks.getProfile } }))
vi.mock('../services/votingService', () => ({ VotingService: { getCriteria: mocks.getCriteria } }))

function show(scoring = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = () => <MantineProvider env="test"><QueryClientProvider client={client}><MemoryRouter><Leaderboard hackathonId="award-1" scoring={scoring} /></MemoryRouter></QueryClientProvider></MantineProvider>
  const result = render(view())
  return { ...result, rerender: () => result.rerender(view()) }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.connected = true
  mocks.subscribe.mockReturnValue(mocks.unsubscribe)
  mocks.user.role = 'admin'
  mocks.getHackathon.mockResolvedValue({ votingRules: { digitalPioneer: true } })
  mocks.getScoreSummary.mockResolvedValue([
    { ideaId: 'value', ideaTitle: 'Value nominee', panelScore: 7.1, judgeCount: 1, voteCount: 20 },
    { ideaId: 'innovation', ideaTitle: 'Innovation nominee', panelScore: 9, judgeCount: 1, voteCount: 2 },
    { ideaId: 'collaboration', ideaTitle: 'Collaboration nominee', panelScore: 6, judgeCount: 1, voteCount: 4 },
    { ideaId: 'tie', ideaTitle: 'Tied nominee', panelScore: 7.1, judgeCount: 1, voteCount: 20 },
    { ideaId: 'unscored', ideaTitle: 'Unscored nominee', panelScore: 0, judgeCount: 0, voteCount: 100 },
    { ideaId: 'team', ideaTitle: 'Team initiative', panelScore: 4.2, judgeCount: 1, voteCount: 17 },
  ])
  mocks.getCriteria.mockResolvedValue([
    { id: 'behavior', name: 'Behavior Demonstration', weight: 70 },
    { id: 'impact', name: 'Business Impact', weight: 30 },
  ])
  mocks.getProfile.mockResolvedValue({ name: 'Example HoD' })
  mocks.getAllScores.mockResolvedValue([
    { ideaId: 'value', judgeId: 'judge-1', criterionId: 'behavior', score: 8, comment: 'Verified impact' },
    { ideaId: 'value', judgeId: 'judge-1', criterionId: 'impact', score: 5 },
    { ideaId: 'value', judgeId: 'judge-2', criterionId: 'behavior', score: 10 },
  ])
})

function visibleRanks(region: HTMLElement) {
  return within(region).getAllByRole('row').slice(1).map((row) => {
    const [rank, nomination] = within(row).getAllByRole('cell')
    return [rank.textContent, nomination.firstElementChild?.textContent]
  })
}

it('ranks BD Individual finalists across categories by completed score alone', async () => {
  show()
  const ranking = await screen.findByRole('region', { name: 'Individual overall ranking' })
  expect(screen.getByRole('button', { name: 'Team' })).toBeInTheDocument()
  expect(screen.queryByRole('columnheader', { name: 'Completed judges' })).not.toBeInTheDocument()
  expect(screen.getAllByRole('table')).toHaveLength(1)
  expect(visibleRanks(ranking)).toEqual([
    ['#1', 'Innovation nominee'], ['#2', 'Tied nominee'], ['#2', 'Value nominee'],
    ['#4', 'Collaboration nominee'], ['—', 'Unscored nominee'],
  ])
  const innovation = within(ranking).getByText('Innovation nominee').closest('tr')!
  expect(within(innovation).getByText('Innovation Breakthrough')).toBeInTheDocument()
})

it('updates the Individual ranking with live votes even after scoring and preserves ranks when filtering', async () => {
  mocks.getScoreSummary.mockResolvedValue([
    { ideaId: 'value', ideaTitle: 'Value nominee', panelScore: 8, judgeCount: 1, voteCount: 10 },
    { ideaId: 'innovation', ideaTitle: 'Innovation nominee', panelScore: 0, judgeCount: 0, voteCount: 20 },
    { ideaId: 'collaboration', ideaTitle: 'Collaboration nominee', panelScore: null, judgeCount: 0, voteCount: 40 },
  ])
  show(false)
  const ranking = await screen.findByRole('region', { name: 'Individual overall ranking' })
  expect(screen.queryByRole('columnheader', { name: 'Committee total / 10' })).not.toBeInTheDocument()
  expect(visibleRanks(ranking)).toEqual([['#1', 'Collaboration nominee'], ['#2', 'Innovation nominee'], ['#3', 'Value nominee']])
  const onUpdate = mocks.subscribe.mock.calls[0][1] as (event: HackathonEvent) => void
  act(() => onUpdate({ event: 'VOTE_UPDATED', ideaId: 'value', voteCount: 50 }))
  await waitFor(() => expect(visibleRanks(ranking)).toEqual([['#1', 'Value nominee'], ['#2', 'Collaboration nominee'], ['#3', 'Innovation nominee']]))
  await userEvent.click(screen.getByRole('button', { name: /Innovation Breakthrough/ }))
  expect(visibleRanks(ranking)).toEqual([['#3', 'Innovation nominee']])
})

it('keeps three independent Team rankings and counts votes in scored categories', async () => {
  mocks.getScoreSummary.mockResolvedValue([
    { ideaId: 'team-customer-low', ideaTitle: 'Customer Team A', panelScore: null, judgeCount: 0, voteCount: 10 },
    { ideaId: 'team-customer-high', ideaTitle: 'Customer Team B', panelScore: null, judgeCount: 0, voteCount: 20 },
    { ideaId: 'team-innovation', ideaTitle: 'Innovation Team', panelScore: null, judgeCount: 0, voteCount: 40 },
    { ideaId: 'team', ideaTitle: 'Team initiative', panelScore: 4.2, judgeCount: 1, voteCount: 17 },
    { ideaId: 'team-collaboration-unscored', ideaTitle: 'Unscored Team', panelScore: null, judgeCount: 0, voteCount: 90 },
  ])
  show(false)
  await userEvent.click(screen.getByRole('button', { name: 'Team' }))
  expect(visibleRanks(await screen.findByRole('region', { name: 'Customer Values' }))).toEqual([['#1', 'Customer Team B'], ['#2', 'Customer Team A']])
  expect(visibleRanks(screen.getByRole('region', { name: 'Innovation Breakthrough' }))).toEqual([['#1', 'Innovation Team']])
  expect(visibleRanks(screen.getByRole('region', { name: 'Collaboration to Win' }))).toEqual([['#1', 'Unscored Team'], ['#2', 'Team initiative']])
})

it('allows only the BD admin to confirm a cutoff and shows the returned tied finalist count', async () => {
  mocks.confirmPool.mockResolvedValue({ pool: 'Individual', places: 1, nominationIds: ['value', 'tie'] })
  show(false)
  const field = await screen.findByLabelText('Places for scoring')
  await userEvent.clear(field)
  await userEvent.type(field, '1')
  await userEvent.click(screen.getByRole('button', { name: 'Confirm shortlist' }))
  const dialog = within(await screen.findByRole('dialog', { name: 'Confirm shortlist' }))
  expect(dialog.getByText('Individual overall ranking')).toBeInTheDocument()
  expect(dialog.getByText(/top 1 nomination by vote count/)).toBeInTheDocument()
  expect(dialog.getByText(/replace the current shortlist/)).toBeInTheDocument()
  expect(mocks.confirmPool).not.toHaveBeenCalled()
  await userEvent.click(dialog.getByRole('button', { name: 'Confirm' }))
  expect(mocks.confirmPool).toHaveBeenCalledTimes(1)
  expect(mocks.confirmPool).toHaveBeenCalledWith('award-1', 'Individual', 1)
  expect(await screen.findByText('Top 1 · 2 shortlisted')).toBeInTheDocument()
})

it('confirms only the selected Team track and leaves the cutoff untouched on cancel', async () => {
  show(false)
  await userEvent.click(screen.getByRole('button', { name: 'Team' }))
  const track = within(await screen.findByRole('region', { name: 'Innovation Breakthrough' }))
  const field = track.getByLabelText('Places for scoring')
  const open = track.getByRole('button', { name: 'Confirm shortlist' })
  expect(open).toBeDisabled()
  await userEvent.type(field, '3')
  await userEvent.click(open)
  const dialog = within(await screen.findByRole('dialog'))
  expect(dialog.getByText('Team · Innovation Breakthrough')).toBeInTheDocument()
  expect(dialog.getByText(/top 3 nominations/)).toBeInTheDocument()
  await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(mocks.confirmPool).not.toHaveBeenCalled()
  mocks.confirmPool.mockResolvedValueOnce({ pool: 'Innovation Breakthrough', places: 3, nominationIds: ['team-innovation'] })
  await userEvent.click(open)
  await userEvent.dblClick(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirm' }))
  expect(mocks.confirmPool).toHaveBeenCalledTimes(1)
  expect(mocks.confirmPool).toHaveBeenCalledWith('award-1', 'Innovation Breakthrough', 3)
})

it('lets a manager read the vote ranking without the BD admin cutoff control', async () => {
  mocks.user.role = 'manager'
  show(false)
  await screen.findByText('Value nominee')
  expect(screen.queryByRole('button', {name: 'Confirm shortlist'})).not.toBeInTheDocument()
})

it('preserves the separate score-only categories for other legacy awards', async () => {
  mocks.getHackathon.mockResolvedValue({ votingRules: { digitalPioneer: false } })
  show(false)
  const values = await screen.findByRole('region', { name: 'Customer Values' })
  expect(visibleRanks(values)).toEqual([['#1', 'Tied nominee'], ['#1', 'Value nominee'], ['—', 'Unscored nominee']])
  expect(visibleRanks(screen.getByRole('region', { name: 'Innovation Breakthrough' }))).toEqual([['#1', 'Innovation nominee']])
})

it('expands and collapses criterion scores from the total and keeps partial evaluations incomplete', async () => {
  const user = userEvent.setup()
  show()
  const row = (await screen.findByText('Value nominee')).closest('tr')!
  const total = within(row).getByRole('button', { name: '7.10' })
  expect(total).toHaveAttribute('aria-expanded', 'false')
  await user.click(total)
  const details = await screen.findByRole('region', { name: 'Committee ratings · Value nominee' })
  expect(within(details).getByText('Behavior Demonstration (70%)')).toBeInTheDocument()
  expect(within(details).getByText('Business Impact (30%)')).toBeInTheDocument()
  expect(within(details).getByText('8')).toBeInTheDocument()
  expect(within(details).getByText('5')).toBeInTheDocument()
  expect(within(details).getByText('7.10')).toBeInTheDocument()
  expect(within(details).getByText('Incomplete')).toBeInTheDocument()
  expect(within(details).getByText('Pending')).toBeInTheDocument()
  await user.click(total)
  expect(screen.queryByRole('region', { name: 'Committee ratings · Value nominee' })).not.toBeInTheDocument()
  expect(screen.queryByRole('columnheader', { name: 'Ratings' })).not.toBeInTheDocument()
})

it('shows detail loading errors without hiding the ranking', async () => {
  mocks.getAllScores.mockRejectedValue(new Error('Unavailable'))
  show()
  const row = (await screen.findByText('Value nominee')).closest('tr')!
  await userEvent.click(within(row).getByRole('button', { name: '7.10' }))
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Unable to load individual ratings'))
  expect(screen.getByRole('region', { name: 'Individual overall ranking' })).toBeInTheDocument()
})

it('keeps rankings restricted to managers', () => {
  mocks.user.role = 'participant'
  show()
  expect(screen.getByText('Manager Access Required')).toBeInTheDocument()
  expect(screen.queryByText('Committee Ranking')).not.toBeInTheDocument()
  expect(mocks.subscribe).not.toHaveBeenCalled()
})

it('refreshes the average, rank and open details when another judge submits', async () => {
  const { unmount } = show()
  const row = (await screen.findByText('Value nominee')).closest('tr')!
  await userEvent.click(within(row).getByRole('button', { name: '7.10' }))
  const onUpdate = mocks.subscribe.mock.calls[0][1] as (event: HackathonEvent) => void
  expect(mocks.subscribe.mock.calls[0][0]).toBe('award-1')
  mocks.getScoreSummary.mockResolvedValue([
    { ideaId: 'value', ideaTitle: 'Value nominee', panelScore: 6.5, judgeCount: 2, voteCount: 20 },
    { ideaId: 'tie', ideaTitle: 'Tied nominee', panelScore: 7.1, judgeCount: 1, voteCount: 20 },
  ])
  mocks.getAllScores.mockResolvedValue([
    { ideaId: 'value', judgeId: 'judge-1', criterionId: 'behavior', score: 6 },
    { ideaId: 'value', judgeId: 'judge-1', criterionId: 'impact', score: 6 },
    { ideaId: 'value', judgeId: 'judge-2', criterionId: 'behavior', score: 7 },
    { ideaId: 'value', judgeId: 'judge-2', criterionId: 'impact', score: 7 },
  ])
  act(() => onUpdate({ event: 'JUDGE_SCORES_UPDATED', ideaId: 'value' }))
  await waitFor(() => expect(within(row).getByRole('button', { name: '6.50' })).toHaveAttribute('aria-expanded', 'true'))
  expect(within(row).getByText('#2')).toBeInTheDocument()
  expect(within(row).getByText('20')).toBeInTheDocument()
  const details = screen.getByRole('region', { name: 'Committee ratings · Value nominee' })
  await waitFor(() => expect(within(details).queryByText('Incomplete')).not.toBeInTheDocument())
  for (const [name, score] of [['Completed Judge', '6'], ['Partial Judge', '7']]) {
    const judgeRow = within(details).getByText(name).closest('tr')!
    expect(within(judgeRow).getAllByText(score)).toHaveLength(2)
    expect(within(judgeRow).getByText(`${score}.00`)).toBeInTheDocument()
  }
  mocks.getScoreSummary.mockResolvedValue([
    { ideaId: 'value', ideaTitle: 'Value nominee', panelScore: 7, judgeCount: 3, voteCount: 20 },
  ])
  act(() => onUpdate({ event: 'JUDGE_SCORES_UPDATED', ideaId: 'value' }))
  await waitFor(() => expect(within(row).getByRole('button', { name: '7.00' })).toBeInTheDocument())
  unmount()
  expect(mocks.unsubscribe).toHaveBeenCalledOnce()
})

it('resubscribes and retrieves missed scores after reconnecting', async () => {
  const { rerender } = show()
  await screen.findByText('Value nominee')
  mocks.connected = false
  rerender()
  expect(mocks.unsubscribe).toHaveBeenCalledOnce()
  mocks.getScoreSummary.mockResolvedValue([
    { ideaId: 'value', ideaTitle: 'Value nominee', panelScore: 8, judgeCount: 2, voteCount: 20 },
  ])
  mocks.connected = true
  rerender()
  await screen.findByRole('button', { name: '8.00' })
  expect(mocks.subscribe).toHaveBeenCalledTimes(2)
})

it('does not fetch individual ratings until a row is expanded', async () => {
  show()
  const row = (await screen.findByText('Value nominee')).closest('tr')!
  expect(mocks.getAllScores).not.toHaveBeenCalled()
  await userEvent.click(within(row).getByRole('button', { name: '7.10' }))
  await waitFor(() => expect(mocks.getAllScores).toHaveBeenCalledTimes(1))
})

it('uses the Team rubric for expanded scores and resolves the HoD name and comments', async () => {
  mocks.getCriteria.mockResolvedValue([
    { id: 'one', name: 'DPA track criterion 1', weight: 40 },
    { id: 'two', name: 'DPA track criterion 2', weight: 30 },
    { id: 'three', name: 'DPA track criterion 3', weight: 30 },
  ])
  mocks.getAllScores.mockResolvedValue(
    [7, 4, 2].map((score, index) => ({
      ideaId: 'team', judgeId: 'hod-1', criterionId: ['one', 'two', 'three'][index], score,
      comment: 'Recommendation: Recommend\n\nJoint outcome',
    })),
  )
  const user = userEvent.setup()
  show()
  await screen.findByText('Collaboration nominee')
  await user.click(screen.getByRole('button', { name: 'Team' }))
  expect(screen.queryByText('Collaboration nominee')).not.toBeInTheDocument()
  await user.type(screen.getByRole('textbox', { name: 'Search nominees' }), 'Example Lead')
  const row = screen.getByText('Team initiative').closest('tr')!
  await user.click(within(row).getByRole('button', { name: '4.20' }))
  const details = within(await screen.findByRole('region', { name: 'Committee ratings · Team initiative' }))
  const memberRow = (await details.findByText('Example HoD')).closest('tr')!
  expect(details.getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
    'Committee / HoD member', 'Weighted total / 10', 'Cross-Functional Synergy (30%)',
    'Shared Goals & Decision Speed (35%)', 'Win-as-a-Team Culture (35%)', 'Comments',
  ])
  expect(within(memberRow).getByText('4.20')).toBeInTheDocument()
  expect(within(memberRow).getByText('Joint outcome')).toBeInTheDocument()
  expect(within(memberRow).queryByText(/Recommendation:/)).not.toBeInTheDocument()
})

it('exports the visible ranking and its current column headers', async () => {
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:ranking')
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  try {
    show()
    await screen.findByText('Value nominee')
    await userEvent.click(screen.getByRole('button', { name: 'Team' }))
    await userEvent.click(screen.getByRole('button', { name: 'Export CSV' }))
    const blob = create.mock.calls[0][0]
    const csv = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsText(blob)
    })
    expect(csv.split('\n')).toEqual([
      '"Rank","Nomination","Category","Committee total / 10","Associate votes"',
      '"1","Team initiative","Collaboration to Win","4.20","17"',
    ])
  } finally {
    create.mockRestore()
    revoke.mockRestore()
    click.mockRestore()
  }
})

it('coalesces a burst of rating notifications into one refresh', async () => {
  show()
  await screen.findByText('Value nominee')
  const before = mocks.getScoreSummary.mock.calls.length
  const onUpdate = mocks.subscribe.mock.calls[0][1] as (event: HackathonEvent) => void
  act(() => {
    for (let i = 0; i < 5; i++) onUpdate({ event: 'JUDGE_SCORES_UPDATED', ideaId: 'value' })
  })
  await waitFor(() => expect(mocks.getScoreSummary).toHaveBeenCalledTimes(before + 1))
  expect(mocks.getAllScores).not.toHaveBeenCalled()
})

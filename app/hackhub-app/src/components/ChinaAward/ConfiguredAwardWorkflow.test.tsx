import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MantineProvider } from '@mantine/core'
import type { ReactNode } from 'react'
import { notifications } from '@mantine/notifications'
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import type { AwardEvent, Locale } from '../../services/awardDirectoryService'
import { awardWorkflow, type Candidate, type Evaluation, type EventNomination, type NominationDraftPayload } from '../../services/configuredAwardWorkflow'
import ConfiguredAwardWorkflow from './ConfiguredAwardWorkflow'
import { createRbcnRegistrationTemplate } from './rbcnRegistrationTemplate'
import { useStageWindow } from './workflowStage'
import { ApiError } from '../../lib/apiClient'

vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn() } }))
vi.mock('../../services/configuredAwardWorkflow', async importOriginal => ({
  ...await importOriginal<typeof import('../../services/configuredAwardWorkflow')>(),
  awardWorkflow: {
    access: vi.fn(), submit: vi.fn(), mine: vi.fn(), submissionSlots: vi.fn(), manageNominations: vi.fn(), deleteNomination: vi.fn(),
    members: vi.fn(), file: vi.fn(), fileUrl: vi.fn(), detail: vi.fn(), draft: vi.fn(), saveDraft: vi.fn(),
    forResubmission: vi.fn(), resubmit: vi.fn(), approvals: vi.fn(), decideBatch: vi.fn(), decide: vi.fn(), vote: vi.fn(), myVotes: vi.fn(), candidates: vi.fn(),
    evaluations: vi.fn(), evaluate: vi.fn(), results: vi.fn(), resultDetails: vi.fn(), exportVotes: vi.fn(),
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
  const drafts = new Map<string, NominationDraftPayload>()
  api.draft.mockImplementation(async (slug, type, track, source) => ({
    payload: drafts.get(JSON.stringify([slug, type, source?.id ?? track, source?.revision])) ?? null,
  }))
  api.saveDraft.mockImplementation(async (slug, type, _version, payload, source) => {
    drafts.set(JSON.stringify([slug, type, source?.id ?? payload.trackId, source?.revision]), payload)
    return { payload }
  })
})
function open(section: string, selectedEvent = event, userId = 'user-1', path = '/start') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/start" element={<ConfiguredAwardWorkflow section={section} event={selectedEvent} userId={userId} locale="en" />} />
      <Route path="/award-events/e/:slug/mine" element={<h2>Submitted nominations</h2>} />
      <Route path="/award-events/e/:slug/nominate" element={<ConfiguredAwardWorkflow section="nominate" event={selectedEvent} userId={userId} locale="en" />} />
    </Routes>
  </MemoryRouter></QueryClientProvider>, { wrapper: WorkflowTestProvider })
}

function WorkflowTestProvider({ children }: { children: ReactNode }) {
  return <MantineProvider env="test">{children}</MantineProvider>
}
const click = (label: string) => fireEvent.click(screen.getByRole('button', { name: label }))

it('selects only approvable pending rows and sends their displayed revisions in one approval request', async () => {
  const first = { ...nomination, canDecide: true }
  const second = { ...first, id: 'nom-3', title: 'Second prototype', revision: 3 }
  const returned = { ...first, id: 'nom-4', title: 'Returned item', status: 'rejected' as const }
  const restricted = { ...first, id: 'nom-5', title: 'Another manager’s item', canDecide: false }
  const rows = [first, second, returned, restricted]
  api.approvals.mockResolvedValueOnce(rows)
    .mockResolvedValue([{ ...first, status: 'approved' }, { ...second, status: 'approved' }, returned, restricted])
  api.decideBatch.mockResolvedValue({ processed: 2 })
  open('approvals')
  expect(await screen.findByRole('heading', { name: 'Manager Approval' })).toBeVisible()
  const all = await screen.findByRole('checkbox', { name: 'Select all approvable nominations' })
  expect(screen.getAllByRole('checkbox')).toHaveLength(3)
  expect(screen.getByRole('button', { name: 'Approve selected (0)' })).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Prototype' }))
  expect(screen.getByRole('button', { name: 'Approve selected (1)' })).toBeEnabled()
  fireEvent.click(all)
  expect(all).toBeChecked()
  fireEvent.click(all)
  expect(screen.getByRole('button', { name: 'Approve selected (0)' })).toBeDisabled()
  fireEvent.click(all)
  click('Approve selected (2)')
  expect(await screen.findByText('Approved 2 nominations.')).toBeVisible()
  expect(api.decideBatch).toHaveBeenCalledExactlyOnceWith(event.slug, { decision: 'approved', items: [
    { id: first.id, revision: first.revision }, { id: second.id, revision: second.revision },
  ] })
  expect(api.approvals).toHaveBeenCalledTimes(2)
  expect(api.decide).not.toHaveBeenCalled()
})

it('requires a shared reason to return the selected nominations in one request', async () => {
  const rows = [{ ...nomination, canDecide: true }, { ...nomination, canDecide: true, id: 'nom-3', title: 'Second prototype' }]
  api.approvals.mockResolvedValueOnce(rows).mockResolvedValue(rows.map(row => ({ ...row, status: 'rejected' })))
  api.decideBatch.mockResolvedValue({ processed: 2 })
  open('approvals')
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select all approvable nominations' }))
  click('Return selected (2)')
  const dialog = within(screen.getByRole('dialog', { name: 'Return 2 selected' }))
  expect(dialog.getByRole('button', { name: 'Confirm return' })).toBeDisabled()
  fireEvent.change(dialog.getByRole('textbox'), { target: { value: '  Add supporting evidence  ' } })
  fireEvent.click(dialog.getByRole('button', { name: 'Confirm return' }))
  expect(await screen.findByText('Returned 2 nominations.')).toBeVisible()
  expect(api.decideBatch).toHaveBeenCalledExactlyOnceWith(event.slug, {
    items: rows.map(({ id, revision }) => ({ id, revision })), decision: 'rejected', comment: 'Add supporting evidence',
  })
})

it.each([undefined, false, true])('shows vote totals on voting buttons only with explicit opt-in (%s)', async showVoteTotals => {
  const definition = { ...event.definition, showVoteTotals }
  api.candidates.mockResolvedValueOnce([{ ...candidate, voteCount: 0 }])
    .mockResolvedValue([{ ...candidate, voted: true, voteCount: 2 }])
  api.vote.mockResolvedValue(undefined)
  open('browse', { ...event, definition })
  fireEvent.click(await screen.findByRole('button', { name: showVoteTotals ? 'Vote (0)' : 'Vote' }))
  expect(await screen.findByRole('button', { name: showVoteTotals ? 'Withdraw vote (2)' : 'Withdraw vote' })).toBeVisible()
})

it('blocks direct scoring access for a vote-only event even for its organiser', async () => {
  open('scoring', { ...event, definition: { ...event.definition, scoringEnabled: false } })
  expect(await screen.findByText('Scoring is disabled for this event.')).toBeVisible()
  expect(api.evaluations).not.toHaveBeenCalled()
})

it('shows vote-only rankings without score columns or score details', async () => {
  api.results.mockResolvedValue([{ ...candidate, rank: 1, averageScore: null, scoreCount: 0, voteCount: 4 }])
  open('results', { ...event, definition: { ...event.definition, scoringEnabled: false } })
  expect(await screen.findByRole('heading', { name: 'Voting results' })).toBeVisible()
  expect(await screen.findByText('Prototype')).toBeVisible()
  expect(screen.getByRole('columnheader', { name: 'Votes' })).toBeVisible()
  expect(screen.queryByRole('columnheader', { name: 'Average score' })).not.toBeInTheDocument()
  expect(api.resultDetails).not.toHaveBeenCalled()
})

it('requests the event voting workbook from the results page and shows download errors', async () => {
  api.results.mockResolvedValue([])
  api.exportVotes.mockRejectedValue(new Error('Export unavailable.'))
  open('results', { ...event, definition: { ...event.definition, scoringEnabled: false } })
  fireEvent.click(await screen.findByRole('button', { name: 'Export voting details (XLSX)' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Export unavailable.')
  expect(api.exportVotes).toHaveBeenCalledWith(event.slug)
})

it.each([true, false])('blocks committee members from opening results directly with scoringEnabled=%s', async scoringEnabled => {
  api.access.mockResolvedValue({ ...fullAccess, canManage: false, canViewResults: true })
  open('results', { ...event, definition: { ...event.definition, scoringEnabled } })
  expect(await screen.findByText('Your account does not have this permission for this event.')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Export voting details (XLSX)' })).not.toBeInTheDocument()
  expect(api.results).not.toHaveBeenCalled()
  expect(api.resultDetails).not.toHaveBeenCalled()
})

it('previews member and uploaded file names, then submits the scoped track and IDs only after confirmation', async () => {
  api.members.mockResolvedValue([{ profileId: 'p-2', name: 'Core member', department: 'Quality' }])
  api.file.mockResolvedValue({ id: 'f-2', name: 'evidence.pdf' })
  api.fileUrl.mockResolvedValue({ url: '/signed-evidence' })
  api.submit.mockResolvedValue(nomination)
  open('nominate')
  fireEvent.change(await screen.findByLabelText('Project name *'), { target: { value: 'New prototype' } })
  const memberSearch = screen.getByLabelText('Find an employee')
  expect(memberSearch).toHaveAttribute('placeholder', 'Type @ to search for employees by Chinese or English name.')
  fireEvent.change(memberSearch, { target: { value: 'Core' } })
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  fireEvent.change(memberSearch, { target: { value: '@Core' } })
  fireEvent.click(await screen.findByRole('option', { name: /Core member/ }))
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
  const preview = within(await screen.findByRole('dialog', { name: 'Nomination preview' }))
  expect(preview.getByText('Core member')).toBeVisible()
  fireEvent.click(preview.getByRole('button', { name: 'Preview attachment' }))
  expect(await preview.findByTitle('PDF preview: evidence.pdf')).toBeVisible()
  expect(api.submit).not.toHaveBeenCalled()
  fireEvent.click(preview.getByRole('button', { name: 'Confirm and submit' }))
  expect(await screen.findByRole('heading', { name: 'Submitted nominations' })).toBeVisible()
  expect(api.submit).toHaveBeenCalledWith('quality-award', {
    title: 'New prototype', nominationType: 'team', trackId: 'quality', answers: { project_name: 'New prototype', members: ['p-2'], file: 'f-2' },
  })
})

it('preserves selected core members and manual names through draft restore and resubmission', async () => {
  const teamEvent = { ...event, definition: { ...event.definition, forms: { team: [
    event.definition.forms.team![0],
    { key: 'core_members', type: 'members' as const, label: 'Core Team Member', required: true },
  ] } } }
  api.forResubmission.mockResolvedValue({ ...nomination, status: 'rejected',
    answers: { ...nomination.answers, core_members: ['p-1'] }, memberNames: { 'p-1': 'First Member' } })
  api.members.mockImplementation(async (_slug, query) => query === 'Fir'
    ? [{ profileId: 'p-1', name: 'First Member', selectionLabel: 'First Member (Sales)' }]
    : [{ profileId: 'p-2', name: 'Second Member', department: 'Quality', selectionLabel: 'Second Member (Quality)' }])
  api.resubmit.mockResolvedValue(nomination)
  const editPath = '/award-events/e/quality-award/nominate?edit=nom-2'
  const view = open('nominate', teamEvent, 'user-1', editPath)
  const members = await screen.findByRole('textbox', { name: /Core Team Member/ })
  expect(members).toHaveAttribute('placeholder',
    'Type @ to search for employees. Separate multiple members with ";", or enter names and departments directly.')
  expect(members).toHaveValue('First Member')
  fireEvent.change(members, { target: { value: '@Fir' } })
  fireEvent.click(await screen.findByRole('option', { name: 'First Member (Sales)' }))
  expect(members).toHaveValue('First Member (Sales)')
  fireEvent.change(members, { target: { value: 'First Member (Sales)；＠Sec' } })
  fireEvent.click(await screen.findByRole('option', { name: 'Second Member (Quality)' }))
  expect(members).toHaveValue('First Member (Sales);Second Member (Quality)')
  expect(api.members).toHaveBeenCalledWith(event.slug, 'Sec', expect.any(AbortSignal))
  const edited = 'Second Member (Quality); First Member (Sales); Ethan Jiang (HRL-CN)'
  fireEvent.change(members, { target: { value: edited } })
  click('Save draft')
  expect(await screen.findByText('Draft saved.')).toBeVisible()
  view.unmount()
  open('nominate', teamEvent, 'user-1', editPath)
  fireEvent.click(await screen.findByRole('button', { name: 'Restore draft' }))
  expect(screen.getByRole('textbox', { name: /Core Team Member/ })).toHaveValue(edited)
  click('Review nomination')
  const preview = within(await screen.findByRole('dialog', { name: 'Nomination preview' }))
  expect(preview.getByText(edited)).toBeVisible()
  fireEvent.click(preview.getByRole('button', { name: 'Confirm and submit' }))
  await waitFor(() => expect(api.resubmit).toHaveBeenCalledWith(event.slug, nomination.id, 2,
    expect.objectContaining({ answers: { project_name: 'Prototype', core_members: ['p-2', 'p-1', 'Ethan Jiang (HRL-CN)'] } })))
})

it('preserves long-text formatting when saving a draft, previewing, returning to edit, and submitting', async () => {
  const richEvent = { ...event, definition: { ...event.definition, forms: { team: [...event.definition.forms.team!,
    { key: 'summary', type: 'richText' as const, label: 'Achievement summary', required: true }] } } }
  api.submit.mockResolvedValue(nomination)
  let view = open('nominate', richEvent)
  fireEvent.change(await screen.findByLabelText('Project name *'), { target: { value: 'New prototype' } })
  const editor = screen.getByRole('textbox', { name: /Achievement summary/ })
  editor.innerHTML = '<div><strong>Measured</strong> impact</div>'
  fireEvent.input(editor)
  click('Save draft')
  expect(await screen.findByText('Draft saved.')).toBeVisible()
  view.unmount()
  view = open('nominate', richEvent)
  fireEvent.click(await screen.findByRole('button', { name: 'Restore draft' }))
  expect(screen.getByRole('textbox', { name: /Achievement summary/ }).querySelector('strong')).toHaveTextContent('Measured')
  click('Review nomination')
  let dialog = await screen.findByRole('dialog', { name: 'Nomination preview' })
  expect(dialog.querySelector('strong')).toHaveTextContent('Measured')
  expect(api.submit).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Back to edit' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(screen.getByRole('textbox', { name: /Achievement summary/ }).querySelector('strong')).toHaveTextContent('Measured')
  click('Review nomination')
  dialog = await screen.findByRole('dialog', { name: 'Nomination preview' })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm and submit' }))
  await waitFor(() => expect(api.submit).toHaveBeenCalledExactlyOnceWith(event.slug, {
    title: 'New prototype', nominationType: 'team', trackId: 'quality',
    answers: { project_name: 'New prototype', summary: 'Measured impact' },
    formats: { summary: [{ runs: [{ text: 'Measured', bold: true }, { text: ' impact' }] }] },
  }))
  view.unmount()
})

it('localizes guidance in the live RBCN form without changing the selected track or draft', async () => {
  const definition = { ...event.definition, ...createRbcnRegistrationTemplate() }
  const rbcnEvent = { ...event, definition }
  const guidance = definition.tracks[1].description!
  const form = (client: QueryClient, locale: Locale) => <QueryClientProvider client={client}><MemoryRouter>
    <ConfiguredAwardWorkflow section="nominate" event={rbcnEvent} userId="user-1" locale={locale} />
  </MemoryRouter></QueryClientProvider>
  const client = new QueryClient()
  const view = render(form(client, 'en'), { wrapper: WorkflowTestProvider })
  fireEvent.change(await screen.findByLabelText('Award Category'), { target: { value: 'delivery' } })
  expect(screen.getByRole('textbox', { name: /Core Team Members/ })).toHaveAttribute('placeholder',
    'Type @ to search for employees. Separate multiple members with ";", or enter names and departments directly.')
  const answer = screen.getByRole('textbox', { name: /Values in Action/ })
  expect(answer).toHaveAccessibleName(/Values in Action \(Deliver Mission \/ Commitment\)/)
  expect(answer).toHaveAttribute('data-placeholder', guidance.en)
  answer.innerHTML = '<strong>Delivered</strong> on schedule'
  fireEvent.input(answer)
  const field = within(answer.closest('.workflow-rich-field') as HTMLElement)
  expect(answer).toHaveAttribute('data-empty', 'false')
  expect(field.queryByText(/Actual actions demonstrating entrepreneurial spirit/)).not.toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Award Category'), { target: { value: 'customer' } })
  expect(answer).toHaveAccessibleName(/Values in Action \(Customer Values & Win-win\)/)
  expect(answer).toHaveAttribute('data-placeholder', definition.tracks[0].description?.en)
  expect(answer.querySelector('strong')).toHaveTextContent('Delivered')
  fireEvent.change(screen.getByLabelText('Award Category'), { target: { value: 'delivery' } })
  click('Save draft')
  expect(await screen.findByText('Draft saved.')).toBeVisible()

  view.rerender(form(client, 'zh'))
  expect(screen.getByLabelText('提名赛道')).toHaveValue('delivery')
  expect(screen.getByRole('textbox', { name: /Core Team Members/ })).toHaveAttribute('placeholder',
    '输入 @ 搜索员工，多位成员用 “;” 分隔，或直接输入姓名和部门。')
  expect(answer).toHaveAccessibleName(/Values in Action（使命必达）/)
  expect(answer).toHaveAttribute('data-placeholder', guidance.zh)
  expect(answer.querySelector('strong')).toHaveTextContent('Delivered')
  expect(field.queryByText(/面对困难和高难度挑战/)).not.toBeInTheDocument()
  expect(field.queryByText(/Actual actions demonstrating entrepreneurial spirit/)).not.toBeInTheDocument()

  view.unmount()
  render(form(new QueryClient(), 'zh'), { wrapper: WorkflowTestProvider })
  const restoredTrack = await screen.findByLabelText('提名赛道')
  expect(restoredTrack).toHaveValue('customer')
  expect(screen.queryByRole('button', { name: '恢复草稿' })).not.toBeInTheDocument()
  fireEvent.change(restoredTrack, { target: { value: 'delivery' } })
  fireEvent.click(await screen.findByRole('button', { name: '恢复草稿' }))
  expect(screen.getByLabelText('提名赛道')).toHaveValue('delivery')
  const restored = screen.getByRole('textbox', { name: /Values in Action/ })
  expect(restored).toHaveTextContent('Delivered on schedule')
  restored.textContent = ''
  fireEvent.input(restored)
  expect(restored).toHaveAttribute('data-empty', 'true')
  expect(restored).toHaveAttribute('data-placeholder', guidance.zh)
})

it('counts typed characters and blocks an over-limit short or long answer before preview', async () => {
  const limited = { ...event, definition: { ...event.definition, forms: { team: [
    { key: 'project_name', type: 'text' as const, label: 'Project name', required: true, maxCharacters: 6 },
    { key: 'summary', type: 'richText' as const, label: 'Summary', required: true, maxCharacters: 5 },
  ] } } }
  open('nominate', limited)
  const title = await screen.findByLabelText('Project name *')
  const summary = screen.getByRole('textbox', { name: /Summary/ })
  expect(screen.getByText('Remaining characters · 6')).toBeVisible()
  expect(screen.getByText('Remaining characters · 5')).toBeVisible()
  fireEvent.change(title, { target: { value: 'Project' } })
  summary.innerHTML = '<strong>一二三四五六</strong>'
  fireEvent.input(summary)
  expect(screen.getAllByText('Over the character limit by 1')).toHaveLength(2)
  click('Review nomination')
  expect(screen.getByRole('alert')).toHaveTextContent('Project name exceeds its character limit.')
  fireEvent.change(title, { target: { value: 'Projec' } })
  click('Review nomination')
  expect(screen.getByRole('alert')).toHaveTextContent('Summary exceeds its character limit.')
  summary.innerHTML = '<strong>一二三四五</strong>'
  fireEvent.input(summary)
  expect(screen.getAllByText('Remaining characters · 0')).toHaveLength(2)
  click('Review nomination')
  expect(await screen.findByRole('dialog', { name: 'Nomination preview' })).toBeVisible()
  expect(api.submit).not.toHaveBeenCalled()
})

it('waits for Chinese input composition before searching an event roster with a full-width @', async () => {
  api.members.mockResolvedValue([{ profileId: 'p-cn', name: '王明', department: 'Engineering' }])
  open('nominate')
  const search = await screen.findByLabelText('Find an employee')
  fireEvent.compositionStart(search)
  fireEvent.change(search, { target: { value: '＠wang' } })
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  fireEvent.change(search, { target: { value: '＠王' } })
  fireEvent.compositionEnd(search)
  fireEvent.click(await screen.findByRole('option', { name: /王明.*Engineering/ }))
  expect(api.members).toHaveBeenCalledExactlyOnceWith(event.slug, '王')
  expect(screen.getByRole('button', { name: /Remove 王明/ })).toBeVisible()
  expect(search).toHaveValue('')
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
  const preview = within(await screen.findByRole('dialog', { name: 'Nomination preview' }))
  expect(await preview.findByRole('img', { name: 'team.jpg' })).toHaveAttribute('src', '/signed-photo')
  expect(api.fileUrl).toHaveBeenCalledWith(event.slug, 'photo-id')
  expect(api.submit).not.toHaveBeenCalled()
})

it('retains the ability to restore an older browser draft only for the same event and employee', async () => {
  localStorage.setItem(JSON.stringify(['award-nomination', 'user-1', event.id, event.version, 'team', null, null]),
    JSON.stringify({ title: '', trackId: 'quality', answers: { project_name: 'Local draft' }, fileNames: {}, memberNames: {} }))
  let view = open('nominate', { ...event, id: 'event-B', slug: 'other-event' })
  await screen.findByLabelText('Project name *')
  expect(screen.queryByRole('button', { name: 'Restore draft' })).not.toBeInTheDocument()
  view.unmount()
  view = open('nominate', event, 'other-user')
  await screen.findByLabelText('Project name *')
  expect(screen.queryByRole('button', { name: 'Restore draft' })).not.toBeInTheDocument()
  view.unmount()
  open('nominate')
  const restore = await screen.findByRole('button', { name: 'Restore draft' })
  await waitFor(() => expect(restore).toBeEnabled())
  fireEvent.click(restore)
  expect(screen.getByLabelText('Project name *')).toHaveValue('Local draft')
  click('Save draft')
  expect(await screen.findByText('Draft saved.')).toBeVisible()
  expect(api.saveDraft).toHaveBeenCalledWith(event.slug, 'team', event.version,
    expect.objectContaining({ answers: { project_name: 'Local draft' } }), undefined)
  expect(localStorage.length).toBe(0)
})

it('saves and restores independent drafts for the selected track', async () => {
  const twoTracks = { ...event, definition: { ...event.definition,
    tracks: [...event.definition.tracks, { id: 'delivery', name: { en: 'Delivery' } }],
  } }
  open('nominate', twoTracks)
  const name = await screen.findByLabelText('Project name *')
  const track = screen.getByLabelText('Award track')
  fireEvent.change(name, { target: { value: 'Quality draft' } })
  click('Save draft')
  expect(await screen.findByText('Draft saved.')).toBeVisible()

  fireEvent.change(track, { target: { value: 'delivery' } })
  expect(screen.queryByRole('button', { name: 'Restore draft' })).not.toBeInTheDocument()
  fireEvent.change(name, { target: { value: 'Delivery draft' } })
  click('Save draft')
  expect(await screen.findByText('Draft saved.')).toBeVisible()

  fireEvent.change(track, { target: { value: 'quality' } })
  fireEvent.click(await screen.findByRole('button', { name: 'Restore draft' }))
  expect(name).toHaveValue('Quality draft')
  fireEvent.change(track, { target: { value: 'delivery' } })
  fireEvent.click(await screen.findByRole('button', { name: 'Restore draft' }))
  expect(name).toHaveValue('Delivery draft')
})

it('reports a server draft save failure and keeps the form editable', async () => {
  api.saveDraft.mockRejectedValueOnce(new Error('Connection interrupted'))
  open('nominate')
  const title = await screen.findByLabelText('Project name *')
  fireEvent.change(title, { target: { value: 'Unsubmitted form' } })
  click('Save draft')
  expect(await screen.findByRole('alert')).toHaveTextContent('Connection interrupted')
  expect(title).toHaveValue('Unsubmitted form')
  expect(title).toBeEnabled()
  expect(screen.queryByText('Draft saved.')).not.toBeInTheDocument()
  expect(api.submit).not.toHaveBeenCalled()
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

it('shows the signed-in name and department in both nomination types and keeps the individual title editable', async () => {
  const label = 'Lynette Li (Engineering)'
  api.access.mockResolvedValue({ ...fullAccess, nomineeDisplayName: label })
  open('nominate', { ...event, definition: { ...event.definition, nominationType: 'both', forms: {
    team: [{ key: 'project_name', label: 'Project name', type: 'text', required: true, useTrackDescription: true }],
  } } })
  const coordinator = await screen.findByLabelText('Team Coordinator')
  expect(coordinator).toHaveValue(label)
  expect(coordinator).toHaveAttribute('readonly')
  click('Individual')
  const title = screen.getByLabelText('Nomination title')
  expect(title).toHaveValue(label)
  fireEvent.change(title, { target: { value: 'Personal achievement' } })
  expect(title).toHaveValue('Personal achievement')
})

it('opens a fresh form in multiple-nomination mode and retries with the same submission identifier', async () => {
  api.submissionSlots.mockResolvedValue([{ nominationType: 'team', deleted: false }])
  api.submit.mockRejectedValueOnce(new Error('Connection interrupted')).mockResolvedValue(nomination)
  open('nominate', { ...event, definition: { ...event.definition, allowMultipleNominations: true } })
  fireEvent.change(await screen.findByLabelText('Project name *'), { target: { value: 'Another project' } })
  expect(api.submissionSlots).not.toHaveBeenCalled()
  click('Review nomination')
  click('Confirm and submit')
  expect(await screen.findByText('Connection interrupted')).toBeVisible()
  const submissionId = api.submit.mock.calls[0][1].submissionId
  expect(submissionId).toBeTruthy()
  click('Confirm and submit')
  expect(await screen.findByRole('heading', { name: 'Submitted nominations' })).toBeVisible()
  expect(api.submit).toHaveBeenLastCalledWith(event.slug, expect.objectContaining({ title: 'Another project', submissionId }))
})

it('lists nominations compactly and opens the complete selected record in a dialog', async () => {
  api.mine.mockResolvedValue([nomination, { ...nomination, id: 'second', title: 'Another project', status: 'approved' }])
  open('mine')
  const first = await screen.findByRole('button', { name: 'Prototype' })
  expect(first.closest('tr')).toHaveTextContent('Pending approval')
  expect(screen.getByRole('button', { name: 'Another project' }).closest('tr')).toHaveTextContent('Approved')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  fireEvent.click(first)
  const dialog = within(await screen.findByRole('dialog', { name: 'Prototype' }))
  expect(dialog.getByRole('heading', { name: 'Submitted form' })).toBeVisible()
  expect(dialog.getByText('Project name')).toBeVisible()
  expect(dialog.getByText('Evidence')).toBeVisible()
  expect(dialog.queryByText('Another project')).not.toBeInTheDocument()
  fireEvent.click(dialog.getByRole('button', { name: 'Close details' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

it('opens complete managed nomination details by double-click or button', async () => {
  api.manageNominations.mockResolvedValue([{ ...candidate, submitterName: 'Submitter', status: 'pending', deleted: false, deleteBy: null }])
  api.detail.mockResolvedValue({ ...nomination, answers: { project_name: 'Prototype', members: ['person'], file: 'file-1' },
    memberNames: { person: 'Core member (Quality)' }, fileNames: { 'file-1': 'Evidence.pdf' } })
  open('manage-nominations')
  const row = within(await screen.findByRole('row', { name: /Prototype/ }))
  expect(api.detail).not.toHaveBeenCalled()
  fireEvent.doubleClick(row.getByText('Pending approval'))
  const dialog = within(await screen.findByRole('dialog', { name: 'Prototype' }))
  expect(await dialog.findByText('Core member (Quality)')).toBeVisible()
  expect(dialog.getByText('Evidence.pdf')).toBeVisible()
  expect(api.detail).toHaveBeenCalledWith(event.slug, nomination.id)
  fireEvent.click(dialog.getByRole('button', { name: 'Close details' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  fireEvent.click(row.getByRole('button', { name: 'View details' }))
  expect(await screen.findByRole('dialog', { name: 'Prototype' })).toBeVisible()
})

it('confirms the chosen nomination before deleting it and shows its retained audit entry', async () => {
  const row = { ...candidate, submitterName: 'Submitter', status: 'approved' as const, deleted: false, deleteBy: null }
  api.manageNominations.mockResolvedValueOnce([row]).mockResolvedValue([{ ...row, deleted: true, deleteBy: 'admin@example.test' }])
  api.deleteNomination.mockResolvedValue(undefined)
  open('manage-nominations')
  const button = await screen.findByRole('button', { name: 'Delete' })
  fireEvent.doubleClick(button)
  expect(api.detail).not.toHaveBeenCalled()
  fireEvent.click(button)
  const dialog = within(await screen.findByRole('dialog', { name: 'Delete nomination?' }))
  expect(dialog.getByText('Prototype')).toBeVisible()
  expect(api.deleteNomination).not.toHaveBeenCalled()
  fireEvent.click(dialog.getByRole('button', { name: 'Confirm deletion' }))
  await waitFor(() => expect(api.deleteNomination).toHaveBeenCalledWith(event.slug, candidate.id))
  expect(await screen.findByText('No matching nominations.')).toBeVisible()
  fireEvent.click(screen.getByLabelText('Show deleted nominations'))
  expect(screen.getByText('admin@example.test')).toBeVisible()
})

it('opens the returned nomination on the nomination route and changes its track without creating a second nomination', async () => {
  const returned: EventNomination = { ...nomination, status: 'rejected', history: [
    { status: 'pending', revision: 1, actorId: 'user-1', at: nomination.createdAt },
    { status: 'rejected', revision: 1, actorId: 'hod-1', at: nomination.updatedAt, comment: 'Attach evidence' },
  ] }
  api.mine.mockResolvedValue([returned])
  api.forResubmission.mockResolvedValue(returned)
  api.resubmit.mockResolvedValue(nomination)
  const twoTracks = { ...event, canManage: false, definition: { ...event.definition,
    tracks: [...event.definition.tracks, { id: 'delivery', name: { en: 'Delivery' } }],
    windows: { ...event.definition.windows, nomination: { opensAt: '2020-01-01T00:00:00Z', closesAt: '2020-02-01T00:00:00Z' } },
  } }
  open('mine', twoTracks)
  fireEvent.click(await screen.findByRole('button', { name: 'Prototype' }))
  const dialog = within(await screen.findByRole('dialog', { name: 'Prototype' }))
  const timeline = within(dialog.getByRole('region', { name: 'Approval timeline' }))
  expect(timeline.getByText('In approval')).toBeVisible()
  expect(timeline.getByText('HoD comment · Attach evidence')).toBeVisible()
  expect(timeline.getByText('Submitted').nextElementSibling).toHaveAttribute('datetime', nomination.createdAt)
  const edit = dialog.getByRole('link', { name: 'Edit and resubmit' })
  expect(edit).toHaveAttribute('href', '/award-events/e/quality-award/nominate?edit=nom-2')
  fireEvent.click(edit)
  expect(await screen.findByLabelText('Project name *')).toHaveValue('Prototype')
  expect(api.forResubmission).toHaveBeenCalledWith(event.slug, nomination.id)
  expect(screen.queryByRole('button', { name: 'Individual' })).not.toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Award track'), { target: { value: 'delivery' } })
  fireEvent.change(screen.getByLabelText('Project name *'), { target: { value: 'Revised' } })
  click('Review nomination')
  click('Confirm and submit')
  await waitFor(() => expect(api.resubmit).toHaveBeenCalledWith(event.slug, 'nom-2', 2,
    expect.objectContaining({ title: 'Revised', trackId: 'delivery', nominationType: 'team' })))
  expect(api.submit).not.toHaveBeenCalled()
})

it('blocks direct edit links for someone else’s returned nomination', async () => {
  api.forResubmission.mockRejectedValue(new ApiError(404, 'Not found'))
  open('nominate', event, 'user-1', '/award-events/e/quality-award/nominate?edit=nom-2')
  expect(await screen.findByRole('alert')).toHaveTextContent('Only your current returned nomination can be resubmitted.')
  expect(screen.queryByLabelText('Project name *')).not.toBeInTheDocument()
  expect(api.resubmit).not.toHaveBeenCalled()
})

it('keeps scoring permission separate from the direct voting page', async () => {
  api.access.mockResolvedValue({ ...fullAccess, canVote: false, canManage: false })
  open('browse')
  expect(await screen.findByText(/does not have this permission/)).toBeVisible()
  expect(api.candidates).not.toHaveBeenCalled()
})

it('opens an approval by double-click and requires a reason to return the reviewed revision', async () => {
  api.approvals.mockResolvedValue([{ ...nomination, canDecide: true }])
  api.decide.mockResolvedValue(undefined)
  open('approvals')
  const record = await screen.findByRole('button', { name: 'Prototype' })
  expect(screen.queryByLabelText('Decision')).not.toBeInTheDocument()
  fireEvent.doubleClick(within(record.closest('tr')!).getByText('Pending approval'))
  const dialog = within(await screen.findByRole('dialog', { name: 'Prototype' }))
  fireEvent.change(dialog.getByLabelText('Decision'), { target: { value: 'rejected' } })
  expect(within(dialog.getByRole('region', { name: 'Approval timeline' })).getByText('In approval')).toBeVisible()
  expect(dialog.getByRole('button', { name: 'Confirm decision' })).toBeDisabled()
  fireEvent.change(dialog.getByLabelText(/HoD comment/), { target: { value: 'Attach evidence' } })
  fireEvent.click(dialog.getByRole('button', { name: 'Confirm decision' }))
  await waitFor(() => expect(api.decide).toHaveBeenCalledWith(event.slug, nomination.id, 2, 'rejected', 'Attach evidence'))
})

it('shows an event manager their own nomination and hides the decision form when another approver is required', async () => {
  api.approvals.mockResolvedValue([
    { ...nomination, canDecide: false },
    { ...nomination, id: 'nom-3', title: 'Another nomination', submitterId: 'user-2', canDecide: true },
  ])
  open('approvals')
  fireEvent.click(await screen.findByRole('button', { name: 'Prototype' }))
  const own = within(await screen.findByRole('dialog', { name: 'Prototype' }))
  expect(own.getByText('A different approver must review your nomination.')).toBeVisible()
  expect(own.queryByRole('button', { name: 'Confirm decision' })).not.toBeInTheDocument()
  fireEvent.click(own.getByRole('button', { name: 'Close details' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  click('Another nomination')
  const assigned = within(await screen.findByRole('dialog', { name: 'Another nomination' }))
  expect(assigned.getByRole('button', { name: 'Confirm decision' })).toBeEnabled()
})

it('syncs the floating vote cart with votes cast and withdrawn from Browse & Vote', async () => {
  let voted = false
  api.candidates.mockImplementation(async () => [{ ...candidate, voted }])
  api.vote.mockImplementation(async (_slug, _id, withdraw) => { voted = !withdraw })
  open('browse')
  fireEvent.click(await screen.findByRole('button', { name: 'Vote' }))
  fireEvent.click(await screen.findByRole('button', { name: 'My votes (1)' }))
  const cart = within(screen.getByRole('dialog', { name: 'My Votes (1)' }))
  expect(cart.getByRole('button', { name: 'Locate Prototype' })).toBeVisible()
  fireEvent.click(cart.getByRole('button', { name: 'Withdraw vote for Prototype' }))
  expect(await cart.findByText('No submitted votes yet.')).toBeVisible()
  expect(screen.getByRole('button', { name: 'My votes (0)' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Vote' })).toBeEnabled()
  expect(api.myVotes).not.toHaveBeenCalled()
  expect(api.vote.mock.calls).toEqual([[event.slug, candidate.id, false], [event.slug, candidate.id, true]])
})

it('locates recorded votes outside the current type and filters without changing withdrawal rules', async () => {
  const both = { ...event, definition: { ...event.definition, nominationType: 'both' as const,
    votingByType: { ...event.definition.votingByType, individual: { scope: 'event' as const, limit: 5, allowWithdrawal: false } },
  } }
  api.candidates.mockResolvedValue([
    { ...candidate, voted: true },
    { ...candidate, id: 'personal', title: 'Personal nomination', nominationType: 'individual', voted: true },
  ])
  open('browse', both)
  await screen.findByRole('heading', { name: 'Prototype' })
  fireEvent.change(screen.getByLabelText('Search nominations'), { target: { value: 'absent' } })
  click('My votes (1)')
  const cart = within(screen.getByRole('dialog', { name: 'My Votes (2)' }))
  expect(cart.getByRole('button', { name: 'Withdraw vote for Prototype' })).toBeEnabled()
  expect(cart.queryByRole('button', { name: 'Withdraw vote for Personal nomination' })).not.toBeInTheDocument()
  fireEvent.click(cart.getByRole('button', { name: 'Locate Personal nomination' }))
  expect(screen.getByRole('button', { name: 'Individual' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByLabelText('Search nominations')).toHaveValue('')
  expect(screen.getByRole('heading', { name: 'Personal nomination' }).closest('article')).toHaveFocus()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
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
  api.vote.mockImplementation(async slug => { votes.add(slug) })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  const page = (current: AwardEvent, locale: Locale = 'en') => <QueryClientProvider client={client}><MemoryRouter>
    <ConfiguredAwardWorkflow section="browse" event={current} userId="user-1" locale={locale} />
  </MemoryRouter></QueryClientProvider>

  const view = render(page(event), { wrapper: WorkflowTestProvider })
  expect(await screen.findByText('Votes used in this pool: 1 / 3')).toBeVisible()
  expect(screen.getByText('Up to 3 votes per track.', { selector: 'strong' })).toBeVisible()
  expect(screen.getByText('Withdrawal allowed.', { selector: 'strong' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Withdraw vote' })).toBeEnabled()
  view.rerender(page(second))
  expect(await screen.findByText('Votes used in this pool: 0 / 1')).toBeVisible()
  expect(screen.getByText('Up to 1 vote per track.', { selector: 'strong' })).toBeVisible()
  expect(screen.getByText('Withdrawal disabled.', { selector: 'strong' })).toBeVisible()
  expect(screen.queryByText('Withdrawal allowed.')).not.toBeInTheDocument()
  view.rerender(page(second, 'zh'))
  expect(screen.getByText('每条赛道最多 1 票。', { selector: 'strong' })).toBeVisible()
  expect(screen.getByText('不可撤票。', { selector: 'strong' })).toBeVisible()
  view.rerender(page(second))
  click('My votes (0)')
  expect(screen.getByText('No submitted votes yet.')).toBeVisible()
  click('Close my votes')
  click('Vote')
  expect(await screen.findByText('Votes used in this pool: 1 / 1')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Voted' })).toBeDisabled()
  expect(api.vote.mock.calls).toEqual([[second.slug, candidate.id, false]])
  view.rerender(page(event))
  expect(await screen.findByText('Votes used in this pool: 1 / 3')).toBeVisible()
  click('My votes (1)')
  expect(within(screen.getByRole('dialog', { name: 'My Votes (1)' }))
    .getByRole('button', { name: 'Withdraw vote for Prototype' })).toBeEnabled()
  expect(api.myVotes).not.toHaveBeenCalled()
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

function observeCandidate() {
  let showCard: () => void = () => { throw new Error('The card has no visibility observer') }
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) {
      showCard = () => callback([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
    }
    observe() {}
    disconnect() {}
  })
  return () => act(() => showCard())
}

it('previews the visible candidate using the image and summary configured for its nomination type', async () => {
  const showCard = observeCandidate()
  try {
    const pilot: AwardEvent = { ...event, definition: { ...event.definition, nominationType: 'individual',
      forms: { individual: [
        { key: 'portrait', type: 'image', label: 'Portrait', required: false },
        { key: 'impact', type: 'richText', label: 'Impact statement', required: false },
        { key: 'recommendation', type: 'text', label: 'One-sentence Recommendation', required: false },
      ] } } }
    api.candidates.mockResolvedValue([{ ...candidate, nominationType: 'individual', voted: true }])
    api.detail.mockResolvedValue({ ...nomination, nominationType: 'individual', answers: {
      portrait: 'photo-1', impact: 'Reduced rework on two lines.', recommendation: '  主动靠前服务  ',
    } })
    api.fileUrl.mockResolvedValue({ url: '/signed-photo' })
    open('browse', pilot)
    const card = await screen.findByRole('article')
    expect(within(card).getByText('Quality', { selector: '.candidate-track' })).toBeVisible()
    expect(within(card).getByText('Voted', { selector: '.candidate-voted' })).toBeVisible()
    expect(api.detail).not.toHaveBeenCalled()
    showCard()
    const summary = await within(card).findByRole('region', { name: 'Nomination summary' })
    expect(summary).toHaveTextContent('Reduced rework on two lines.')
    expect(summary).toHaveAttribute('tabindex', '0')
    const tag = within(card).getByText('主动靠前服务', { selector: 'span' })
    expect(summary.nextElementSibling).toBe(tag)
    expect(tag.nextElementSibling).toBe(within(card).getByRole('button', { name: 'View details' }))
    fireEvent.click(tag)
    expect(api.vote).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(api.detail).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(card.querySelector('img')).toHaveAttribute('src', '/signed-photo'))
    expect(api.fileUrl).toHaveBeenCalledWith(event.slug, 'photo-1')
    fireEvent.error(card.querySelector('img')!)
    expect(card.querySelector('img')).toBeNull()
  } finally { vi.unstubAllGlobals() }
})

it('loads a visible text-only recommendation and hides empty or owner-only answers on vote cards', async () => {
  const showCard = observeCandidate()
  try {
    const pilot: AwardEvent = { ...event, owner: false, definition: { ...event.definition,
      forms: { team: [{ key: 'field_1', type: 'text', label: 'One-sentence Recommendation', required: false }] } } }
    api.candidates.mockResolvedValue([candidate])
    api.detail.mockResolvedValue({ ...nomination, answers: { field_1: 'Better tools for everyone' } })
    const view = open('browse', pilot)
    const card = await screen.findByRole('article')
    expect(api.detail).not.toHaveBeenCalled()
    showCard()
    expect(await within(card).findByText('Better tools for everyone')).toBeVisible()
    view.unmount()

    api.myVotes.mockResolvedValue([{ ...candidate, voted: true }])
    const records = open('records', pilot)
    await screen.findByRole('article')
    showCard()
    expect(api.detail).toHaveBeenCalledTimes(1)
    records.unmount()

    api.detail.mockResolvedValue({ ...nomination, answers: { field_1: '  ', recommendation: 'Private note', impact: 'Summary' } })
    open('browse', { ...pilot, definition: { ...pilot.definition, forms: { team: [
      { key: 'recommendation', type: 'text', label: 'One-sentence Recommendation', required: false, ownerOnly: true },
      ...pilot.definition.forms.team!,
      { key: 'impact', type: 'richText', label: 'Impact', required: true },
    ] } } })
    const second = await screen.findByRole('article')
    showCard()
    expect(await within(second).findByText('Summary')).toBeVisible()
    expect(second.querySelector('.candidate-recommendation')).toBeNull()
    expect(second).not.toHaveTextContent('Private note')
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
  fireEvent.click(await screen.findByRole('button', { name: 'Prototype' }))
  expect(await screen.findByRole('button', { name: 'Edit and resubmit' })).toBeDisabled()
  expect(screen.queryByLabelText('Project name *')).toBeNull()
})

it('guards the direct resubmission URL before loading the nomination', async () => {
  open('nominate', memberClosed, 'user-1', '/award-events/e/quality-award/nominate?edit=nom-2')
  expect(await screen.findByText('Resubmission is coming soon.')).toBeVisible()
  expect(notifications.show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Resubmission is coming soon.' }))
  expect(api.forResubmission).not.toHaveBeenCalled()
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

it.each([
  ['nomination', 'Nomination'], ['resubmission', 'Resubmission'], ['approval', 'HoD Approval'],
  ['voting', 'Voting'], ['scoring', 'Committee Scoring'],
] as const)('enables and closes %s on a page kept open across both Beijing-time boundaries', (stage, label) => {
  vi.useFakeTimers()
  const opensAt = '2027-04-01T09:00:00+08:00'
  const closesAt = '2027-04-01T09:00:05+08:00'
  vi.setSystemTime(Date.parse(opensAt) - 1000)
  try {
    const timed = { ...event, canManage: false, definition: { ...event.definition, windows: { [stage]: { opensAt, closesAt } } } }
    const hook = renderHook(() => useStageWindow(timed, stage))
    expect(hook.result.current).toEqual({ open: false, reason: label + ' is coming soon.' })
    act(() => { vi.advanceTimersByTime(1000) })
    expect(hook.result.current.open).toBe(true)
    act(() => { vi.advanceTimersByTime(5000) })
    expect(hook.result.current).toEqual({ open: false, reason: label + ' Section is closed at 1 Apr 2027, 09:00:05 (Asia/Shanghai).' })
    hook.unmount()
  } finally { vi.useRealTimers() }
})

it('blocks a direct ranking page when approval and scoring are the only available permissions', async () => {
  api.access.mockResolvedValue({ ...fullAccess, canManage: false })
  open('results')
  expect(await screen.findByText('Your account does not have this permission for this event.')).toBeVisible()
  expect(api.results).not.toHaveBeenCalled()
})

it.each([
  ['nominate', 'Nomination', 'submissionSlots', '/start'],
  ['nominate', 'Resubmission', 'forResubmission', '/award-events/e/quality-award/nominate?edit=nom-2'],
  ['approvals', 'HoD Approval', 'approvals', '/start'],
  ['browse', 'Voting', 'candidates', '/start'],
  ['scoring', 'Committee Scoring', 'evaluations', '/start'],
] as const)('blocks a closed %s URL before loading %s data', async (section, title, request, path) => {
  api.access.mockResolvedValue({ ...fullAccess, canManage: false })
  const closed = { ...event, canManage: false, definition: { ...event.definition, windows: {} } }
  open(section, closed, 'user-1', path)
  expect(await screen.findByText(title + ' is coming soon.', { selector: '[role="status"]' })).toBeVisible()
  expect(api[request]).not.toHaveBeenCalled()
})

it('lists approved nominations and explains why they cannot be rated when no rubric is configured', async () => {
  api.evaluations.mockResolvedValue([{ candidate, criteria: [], scores: null, comment: null, weightedTotal: null }])
  api.detail.mockResolvedValue({ ...nomination, status: 'approved' })
  open('scoring')
  expect(await screen.findByText(/Scoring criteria are not configured/)).toBeVisible()
  expect(screen.getByText('No scoring criteria')).toBeVisible()
  click(candidate.title)
  const dialog = await screen.findByRole('dialog', { name: candidate.title })
  expect(within(dialog).getByText(/No scoring criteria are available/)).toBeVisible()
  expect(within(dialog).queryByRole('button', { name: 'Submit rating' })).not.toBeInTheDocument()
})

it('scores against the event rubric and shows committee rank and votes as separate results', async () => {
  const description = 'Score the measurable results documented in the nomination.'
  const sheet: Evaluation = { candidate, criteria: [
    { label: 'Impact', labelZh: '影响力', weight: 60, description: { en: description, zh: '根据提名中记录的可衡量成果评分。' } },
    { label: 'Quality', weight: 40 },
  ], scores: null, comment: null, weightedTotal: null }
  api.evaluations.mockResolvedValue([sheet])
  api.detail.mockResolvedValue(nomination)
  api.evaluate.mockImplementation(async () => {
    api.evaluations.mockResolvedValue([{ ...sheet, scores: [8, 9], weightedTotal: 8.4 }])
  })
  api.results.mockResolvedValue([{ ...candidate, rank: 1, averageScore: 8.4, scoreCount: 2, voteCount: 4 }])
  api.resultDetails.mockResolvedValue({ criteria: sheet.criteria, evaluations: [
    { scorerId: 'judge-1', scorerName: 'Reviewer A', scores: [8, 9], weightedTotal: 8.4, comment: 'Verified' },
  ] })
  const view = open('scoring')
  const scoring = await screen.findByRole('button', { name: 'Prototype' })
  expect(screen.queryByRole('button', { name: 'Submit rating' })).not.toBeInTheDocument()
  fireEvent.click(scoring)
  const dialog = within(await screen.findByRole('dialog', { name: 'Prototype' }))
  expect(dialog.getByRole('button', { name: 'Submit rating' })).toBeDisabled()
  expect(await within(dialog.getByRole('region', { name: 'Nomination details' })).findByText('Project name')).toBeVisible()
  const criteria = within(dialog.getByRole('region', { name: 'Scoring criteria' }))
  const impact = criteria.getByRole('spinbutton', { name: 'Impact · 60%' })
  expect(impact).toHaveAccessibleDescription(description)
  expect(impact).toHaveAttribute('max', '10')
  expect(impact.parentElement).toHaveTextContent('/ 10')
  expect(criteria.queryByText(description, { selector: '.workflow-score-description' })).not.toBeInTheDocument()
  fireEvent.click(criteria.getByRole('button', { name: 'About Impact' }))
  expect(await criteria.findByText(description, { selector: '.workflow-score-description' })).toBeVisible()
  expect(criteria.queryByRole('button', { name: 'About Quality' })).not.toBeInTheDocument()
  expect(api.evaluate).not.toHaveBeenCalled()
  fireEvent.change(impact, { target: { value: '8' } })
  fireEvent.change(screen.getByLabelText('Quality · 40%'), { target: { value: '9' } })
  expect(screen.getByText('Weighted total · 8.40 / 10')).toBeVisible()
  fireEvent.change(screen.getByLabelText('Comments'), { target: { value: 'Verified' } })
  click('Submit rating')
  await waitFor(() => expect(api.evaluate).toHaveBeenCalledWith(event.slug, candidate.id, [8, 9], 'Verified'))
  expect(await screen.findByRole('cell', { name: '8.40 / 10' })).toBeVisible()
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
  expect(breakdown.getByRole('row', { name: /Reviewer A 8 9 8.40/ })).toBeVisible()
  expect(breakdown.queryByRole('columnheader', { name: 'Comments' })).not.toBeInTheDocument()
  expect(breakdown.queryByText('Verified')).not.toBeInTheDocument()
  expect(api.resultDetails).toHaveBeenCalledWith(event.slug, candidate.id)
})

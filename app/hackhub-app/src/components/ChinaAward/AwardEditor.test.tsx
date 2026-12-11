import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MantineProvider } from '@mantine/core'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { awardDirectory, type AwardDefinition, type AwardEvent } from '../../services/awardDirectoryService'
import { AwardEditor } from './AwardEditor'

vi.mock('../../services/awardDirectoryService', () => ({
  awardDirectory: { create: vi.fn(), save: vi.fn(), image: vi.fn(), publish: vi.fn() },
}))

// jsdom does not implement the modal dialog methods used by this page.
const dialog = HTMLDialogElement.prototype
const originalShow = Object.getOwnPropertyDescriptor(dialog, 'showModal')
const originalClose = Object.getOwnPropertyDescriptor(dialog, 'close')
beforeAll(() => {
  Object.defineProperties(dialog, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false } },
  })
})
afterAll(() => {
  if (originalShow) Object.defineProperty(dialog, 'showModal', originalShow)
  else Reflect.deleteProperty(dialog, 'showModal')
  if (originalClose) Object.defineProperty(dialog, 'close', originalClose)
  else Reflect.deleteProperty(dialog, 'close')
})

function eventFrom(slug: string, definition: AwardDefinition): AwardEvent {
  return { slug, definition, id: 'draft-1', version: 7, entryType: 'configured',
    featuredOrder: null, published: false, followed: false, canManage: true }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(awardDirectory.create).mockImplementation(async (slug, definition) => eventFrom(slug, definition))
  vi.mocked(awardDirectory.save).mockImplementation(async (slug, version, definition) =>
    ({ ...eventFrom(slug, definition), version: version + 1 }))
})

function PreviewRoute() {
  return <output aria-label="Preview path">{useLocation().pathname}</output>
}

function openEditor(event?: AwardEvent, hash = '') {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<MantineProvider env="test"><QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={['/award-events/manage' + hash]}>
      <Routes>
        <Route path="/award-events/manage" element={<AwardEditor locale="en" userId="organizer-1" creatorEmail="creator@example.test" event={event} />} />
        <Route path="/award-events/e/:slug" element={<PreviewRoute />} />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider></MantineProvider>)
  return cache
}

function setValue(field: HTMLElement, value: string) {
  fireEvent.change(field, { target: { value } })
}

function fillIdentity() {
  setValue(screen.getByLabelText(/^Event name$/i), 'Digital Projects 2027')
  setValue(screen.getByLabelText(/^Organiser$/i), 'BD China')
}

function submit() {
  fireEvent.click(screen.getByText(/save draft and preview/i, { selector: 'button[type="submit"]' }))
}

function openTracks() {
  fireEvent.click(screen.getByText(/^Award tracks ·/, { selector: 'summary' }))
}

it('defaults to one nomination per type and saves the opt-in from Award tracks', async () => {
  openEditor()
  fillIdentity()
  openTracks()
  const toggle = screen.getByRole('checkbox', { name: 'Allow multiple nominations per person' })
  expect(toggle).not.toBeChecked()
  fireEvent.click(toggle)
  submit()
  expect(await screen.findByLabelText('Preview path')).toBeVisible()
  expect(vi.mocked(awardDirectory.create).mock.calls[0][1].allowMultipleNominations).toBe(true)
})

it('saves a vote-only activity without scoring dates or criteria', async () => {
  openEditor(undefined, '#scoring')
  fillIdentity()
  const toggle = screen.getByRole('checkbox', { name: 'Enable scoring (optional)' })
  expect(toggle).toBeChecked()
  const scoringOpens = document.querySelector<HTMLInputElement>('[name="scoring-opens"]')!
  setValue(scoringOpens, '2027-01-03T09:00')
  fireEvent.click(toggle)
  expect(scoringOpens).toBeDisabled()
  submit()
  expect(await screen.findByLabelText('Preview path')).toBeVisible()
  const [, definition] = vi.mocked(awardDirectory.create).mock.calls[0]
  expect(definition).toMatchObject({ scoringEnabled: false, criteria: [], votingByType: { team: { limit: 5 } } })
  expect(definition.windows.scoring).toBeUndefined()
})

it('saves the reordered team fields with their original keys and keeps the individual form order', async () => {
  openEditor()
  fillIdentity()
  fireEvent.click(screen.getByText('Nomination forms', { selector: 'summary' }))
  const team = within(screen.getByRole('group', { name: 'Team nomination form' }))
  expect(team.getByLabelText('Move Project Name up')).toBeDisabled()
  expect(team.getByLabelText('Move Supporting Attachment down')).toBeDisabled()
  fireEvent.click(team.getByLabelText('Move Core Team Members up'))
  fireEvent.click(team.getByLabelText('Move Project Name down'))
  expect(team.getAllByText(/^(Core Team Members|Project Name|Team Photo) ·/, { selector: 'summary' })
    .map(summary => summary.textContent?.split(' · ')[0])).toEqual(['Core Team Members', 'Project Name', 'Team Photo'])
  expect(awardDirectory.create).not.toHaveBeenCalled()

  submit()
  expect(await screen.findByLabelText('Preview path')).toBeVisible()
  const [, definition] = vi.mocked(awardDirectory.create).mock.calls[0]
  expect(definition.forms.team?.map(field => field.key)).toEqual([
    'core_members', 'project_name', 'team_photo', 'achievement_summary', 'business_impact', 'culture', 'attachment',
  ])
  expect(definition.forms.individual?.map(field => field.key)).toEqual([
    'personal_photo', 'executive_summary', 'business_impact', 'culture', 'tags', 'attachment',
  ])
})

it('creates an RBCN team-only draft with four bilingual tracks and the preset pictures', async () => {
  const fetch = vi.fn(async () => new Response(new Blob(['preview'], { type: 'image/jpeg' })))
  vi.stubGlobal('fetch', fetch)
  vi.mocked(awardDirectory.image).mockImplementation(async (_slug, purpose) => ({ id: purpose + '-id' }))
  try {
    openEditor()
    setValue(screen.getByLabelText('Registration template'), 'rbcn')
    expect(screen.getByLabelText('Event name')).toHaveValue('2026 RBCN Excellent Team Award')
    expect(screen.getByLabelText('Nomination type')).toHaveValue('team')
    expect(screen.getByRole('img', { name: 'Event card cover preview' })).toBeVisible()
    fireEvent.click(screen.getByText('Nomination forms', { selector: 'summary' }))
    const valuesSummary = screen.getByText(/Values in Action.*Long text/, { selector: 'summary' })
    fireEvent.click(valuesSummary)
    const values = within(valuesSummary.closest('details')!)
    fireEvent.click(values.getByText('Track-specific guidance (optional)', { selector: 'summary' }))
    expect(values.getByLabelText('Parenthetical label (English)')).toHaveValue('Customer Values & Win-win')
    setValue(values.getByLabelText('Parenthetical label (English)'), '  Customer outcomes  ')
    setValue(values.getByLabelText('Track input prompt (English)'), '  Describe customer outcomes.  ')
    setValue(values.getByLabelText('Track to configure'), 'delivery')
    expect(values.getByLabelText('Parenthetical label (English)')).toHaveValue('Deliver Mission / Commitment')
    setValue(values.getByLabelText('Parenthetical label (Chinese)'), '交付承诺')
    setValue(values.getByLabelText('Track input prompt (Chinese)'), '举例说明如何兑现交付承诺。')
    submit()
    expect(await screen.findByLabelText('Preview path', undefined, { timeout: 5000 })).toBeVisible()
    const [, definition, roster] = vi.mocked(awardDirectory.create).mock.calls[0]
    expect(roster).toBeUndefined()
    expect(definition.tracks.map(track => track.name.zh)).toEqual(['聚力共赢', '使命必达', '协同共进', '创变未来'])
    expect(Object.keys(definition.forms)).toEqual(['team'])
    expect(definition.forms.team).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'background', maxWords: 300, help: expect.stringContaining('Please briefly describe'),
        helpZh: expect.stringContaining('请简要描述项目背景') }),
      expect.objectContaining({ key: 'values', maxWords: 500, useTrackDescription: true, guidanceByTrack: expect.objectContaining({
        customer: expect.objectContaining({ labelSuffix: 'Customer outcomes', help: 'Describe customer outcomes.' }),
        delivery: expect.objectContaining({ labelSuffixZh: '交付承诺', helpZh: '举例说明如何兑现交付承诺。' }),
      }) }),
      expect.objectContaining({ key: 'attachment', maxFileMiB: 20, allowArchives: false }),
    ]))
    expect(definition.prizes).toBeUndefined()
    expect(awardDirectory.save).toHaveBeenCalledWith('2026-rbcn-excellent-team-award', 7,
      expect.objectContaining({ coverImageId: 'cover-id', backgroundImageId: 'background-id' }))
    expect(fetch).toHaveBeenCalledTimes(1)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('saves custom bilingual form prompts, prize text and contacts in the draft', async () => {
  openEditor()
  fillIdentity()
  fireEvent.click(screen.getByText('Nomination forms', { selector: 'summary' }))
  const summary = screen.getAllByText(/Achievement Summary.*Long text/, { selector: 'summary' })[0]
  fireEvent.click(summary)
  const row = within(summary.closest('details')!)
  setValue(row.getByLabelText('Input prompt (Chinese)'), '  请描述成果。  ')
  setValue(row.getByLabelText('Input prompt (English)'), '  Describe your outcome.  ')
  const characterLimit = row.getByLabelText('Character limit (optional)')
  expect(characterLimit).toHaveAttribute('max', '27200')
  setValue(characterLimit, '1200')
  fireEvent.click(screen.getByText('Prizes (Optional)', { selector: 'summary' }))
  const prizes = screen.getByLabelText('Prize description (Chinese)').closest('details')!
  expect(prizes).toHaveAttribute('data-registration-section', 'prizes')
  setValue(within(prizes).getByLabelText('Prize description (Chinese)'), '团队奖杯')
  setValue(within(prizes).getByLabelText('Prize description (English)'), 'Team trophy')
  fireEvent.click(screen.getByText('Event Contacts', { selector: 'summary' }))
  expect(screen.getByLabelText('Award Event Coordinator Email')).toHaveValue('creator@example.test')
  const department = screen.getByLabelText('Department Email')
  expect(department).toHaveValue('')
  setValue(department, 'department@example.test')
  submit()
  expect(await screen.findByLabelText('Preview path')).toBeVisible()
  const [, definition] = vi.mocked(awardDirectory.create).mock.calls[0]
  expect(definition.forms.team).toContainEqual(expect.objectContaining({ help: 'Describe your outcome.', helpZh: '请描述成果。', maxCharacters: 1200 }))
  expect(definition.prizes).toEqual({ zh: '团队奖杯', en: 'Team trophy' })
  expect(definition.contacts).toEqual({ coordinatorEmail: 'creator@example.test', departmentEmail: 'department@example.test' })
})

it('keeps unsaved event fields when the organiser dismisses the optional file picker', async () => {
  openEditor()
  fillIdentity()
  fireEvent.click(screen.getByText('Permission rosters', { selector: 'summary' }))
  const input = screen.getByLabelText(/^Employee roster \(/)
  fireEvent.change(input, { target: { files: [] } })
  const cancelled = new Event('cancel', { cancelable: true })
  fireEvent(screen.getByRole('dialog'), cancelled)
  expect(cancelled.defaultPrevented).toBe(true)
  expect(screen.getByRole('dialog')).toBeVisible()
  expect(screen.getByLabelText('Event name')).toHaveValue('Digital Projects 2027')
  expect(awardDirectory.create).not.toHaveBeenCalled()
  submit()
  expect(await screen.findByLabelText('Preview path')).toBeVisible()
  expect(vi.mocked(awardDirectory.create).mock.calls[0][2]).toBeUndefined()
})

it('keeps up to five prize photos, including pasted screenshots, without requiring prize text', async () => {
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL(file: File) { return `blob:${file.name}` }
    static revokeObjectURL() { /* No real blob URL was created. */ }
  })
  try {
    vi.mocked(awardDirectory.image).mockImplementation(async (_slug, _purpose, file) => ({ id: file.name }))
    openEditor()
    fillIdentity()
    fireEvent.click(screen.getByText('Prizes (Optional)', { selector: 'summary' }))
    const input = screen.getByLabelText('Prize photos')
    const photos = Array.from({ length: 6 }, (_, index) => new File(['image'], `photo-${index}.png`, { type: 'image/png' }))
    fireEvent.change(input, { target: { files: photos } })
    expect(screen.getByRole('alert')).toHaveTextContent('up to 5 prize photos')
    fireEvent.change(input, { target: { files: photos.slice(0, 5) } })
    expect(input).toBeDisabled()
    expect(screen.getByRole('img', { name: 'Prize photo 1' })).toHaveAttribute('src', 'blob:photo-0.png')
    fireEvent.click(screen.getByRole('button', { name: 'Remove Prize photo 1' }))
    fireEvent.paste(input, { clipboardData: { files: [photos[5]] } })
    expect(screen.getByRole('img', { name: 'Prize photo 5' })).toHaveAttribute('src', 'blob:photo-5.png')
    submit()
    await waitFor(() => {
      expect(screen.queryByRole('alert')?.textContent).toBeUndefined()
      expect(awardDirectory.save).toHaveBeenCalled()
    })
    expect(await screen.findByLabelText('Preview path')).toBeVisible()
    const [, initial] = vi.mocked(awardDirectory.create).mock.calls[0]
    expect(initial.prizeImageIds).toBeUndefined()
    expect(initial.prizes).toBeUndefined()
    expect(awardDirectory.image).toHaveBeenCalledTimes(5)
    expect(awardDirectory.save).toHaveBeenCalledWith('digital-projects-2027', 7,
      expect.objectContaining({ prizeImageIds: photos.slice(1).map(file => file.name) }))
  } finally {
    vi.unstubAllGlobals()
  }
})

it('saves the shared criterion names and explanations in both languages', async () => {
  openEditor()
  fillIdentity()
  fireEvent.click(screen.getByText('Scoring rules', { selector: 'summary' }))
  const firstCriterion = screen.getByRole('group', { name: 'Criterion 1' })
  const fields = within(firstCriterion)
  setValue(fields.getByLabelText(/^Chinese criterion name/), '贡献')
  setValue(fields.getByLabelText(/^Criterion name \(English\)/), 'Contribution')
  setValue(fields.getByLabelText(/^Criterion explanation \(Chinese\)/), '描述可衡量的成果。')
  setValue(fields.getByLabelText(/^Criterion explanation \(English\)/), 'Describe measurable outcomes.')
  submit()
  expect(await screen.findByLabelText('Preview path')).toBeVisible()
  expect(vi.mocked(awardDirectory.create).mock.calls[0][1].criteria?.[0]).toEqual({
    label: 'Contribution', labelZh: '贡献', weight: 70,
    description: { en: 'Describe measurable outcomes.', zh: '描述可衡量的成果。' },
  })
})

it('lists incomplete fields, opens a collapsed section from the alert and saves after correction', async () => {
  openEditor()
  fillIdentity()
  const form = screen.getByLabelText('Event settings').closest('form')!
  const tracks = within(form.querySelector('details[data-registration-section="tracks"]')!)
  const track = tracks.getByDisplayValue('Customer Values')
  const fieldLabel = form.querySelector<HTMLInputElement>('details.award-rule-row input[required]')!
  setValue(track, '')
  setValue(fieldLabel, '')

  submit()

  expect(track).toHaveFocus()
  expect(track.closest('details')).toHaveAttribute('open')
  expect(fieldLabel.closest('details.registration-section')).not.toHaveAttribute('open')
  expect(awardDirectory.create).not.toHaveBeenCalled()

  const alert = screen.getByRole('alert')
  expect(alert).toHaveTextContent('Check these fields before saving your draft.')
  expect(within(alert).getAllByRole('listitem')).toHaveLength(2)
  expect(within(alert).getByRole('button', { name: /award tracks.*english name/i })).toBeVisible()
  fireEvent.click(within(alert).getByRole('button', { name: /nomination forms.*field label/i }))
  expect(fieldLabel).toHaveFocus()
  expect(fieldLabel.closest('details')).toHaveAttribute('open')
  expect(fieldLabel.closest('details.registration-section')).toHaveAttribute('open')

  setValue(track, 'Customer Values')
  expect(within(screen.getByRole('alert')).getAllByRole('listitem')).toHaveLength(1)
  setValue(fieldLabel, 'Project name')
  submit()
  expect(await screen.findByLabelText('Preview path')).toBeVisible()
})

it('explains which basic details are missing and does not send an incomplete draft', () => {
  openEditor()
  setValue(screen.getByLabelText('Event name'), '   ')
  submit()
  const alert = within(screen.getByRole('alert'))
  expect(alert.getAllByRole('listitem')).toHaveLength(3)
  expect(alert.getByRole('button', { name: 'Event name' })).toBeVisible()
  expect(alert.getByRole('button', { name: 'Organiser' })).toBeVisible()
  expect(alert.getByRole('button', { name: 'Event URL slug' })).toBeVisible()
  expect(screen.getByLabelText('Event name')).toHaveFocus()
  expect(awardDirectory.create).not.toHaveBeenCalled()

  setValue(screen.getByLabelText('Organiser'), 'BD China')
  expect(alert.getAllByRole('listitem')).toHaveLength(2)
  setValue(screen.getByLabelText('Event name'), 'Digital Projects 2027')
  expect(screen.getByLabelText('Event URL slug')).toHaveValue('digital-projects-2027')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

it('registers a new event with independent BD forms, award pools and scoring, then opens that event’s preview', async () => {
  const cache = openEditor()
  fillIdentity()
  expect(screen.getByLabelText(/event url slug/i)).toHaveValue('digital-projects-2027')
  expect(screen.getByLabelText('Show vote totals')).not.toBeChecked()
  submit()

  expect(await screen.findByLabelText('Preview path')).toHaveTextContent('/award-events/e/digital-projects-2027')
  expect(awardDirectory.create).toHaveBeenCalledOnce()
  const [slug, definition] = vi.mocked(awardDirectory.create).mock.calls[0]
  expect(definition).toMatchObject({
    title: { en: 'Digital Projects 2027' }, organizer: 'BD China', nominationType: 'both', poolMode: 'separate',
    timezone: 'Asia/Shanghai', showVoteTotals: false,
    votingByType: {
      team: { scope: 'track', limit: 5, allowWithdrawal: true },
      individual: { scope: 'event', limit: 5, allowWithdrawal: true },
    },
    criteria: [
      expect.objectContaining({ label: 'Behavior Demonstration', labelZh: '行为示范', weight: 70 }),
      expect.objectContaining({ label: 'Business Impact', labelZh: '业务影响', weight: 30 }),
    ],
  })
  expect(definition.windows).toEqual({})
  expect(definition).not.toHaveProperty('criteriaByType')
  expect(definition.tracks.map(track => track.name.en)).toEqual(['Customer Values', 'Innovation Breakthrough', 'Collaboration to Win'])
  expect(definition.forms.team).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'project_name' }), expect.objectContaining({ type: 'members' })]))
  expect(definition.forms.individual).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'image' })]))
  expect(cache.getQueryData(['award-directory', 'organizer-1', 'event', slug])).toMatchObject({ slug, definition })
  expect(awardDirectory.publish).not.toHaveBeenCalled()
  expect(awardDirectory.save).not.toHaveBeenCalled()
})

it('saves the vote total opt-in selected during creation', async () => {
  openEditor()
  fillIdentity()
  fireEvent.click(screen.getByLabelText('Show vote totals'))
  submit()
  expect(await screen.findByLabelText('Preview path')).toBeVisible()
  expect(vi.mocked(awardDirectory.create).mock.calls[0][1].showVoteTotals).toBe(true)
})

it('validates the optional roster and lets an organiser replace a rejected workbook without losing the draft', async () => {
  vi.mocked(awardDirectory.create).mockRejectedValueOnce(new Error('Invalid employee workbook header.'))
  openEditor()
  fillIdentity()
  const section = screen.getByText('Permission rosters', { selector: 'summary' })
  const template = screen.getByText('Download the employee and HoD roster template (.xlsx)')
  expect(template).toHaveAttribute('href', '/templates/award-employee-roster.xlsx')
  expect(template).toHaveAttribute('download')
  const contacts = screen.getByText('Event Contacts', { selector: 'summary' }).closest('details')
  expect(section.closest('details')?.nextElementSibling).toBe(contacts)
  expect(contacts).toBe(section.closest('fieldset')!.lastElementChild)
  fireEvent.click(section)
  const input = screen.getByLabelText(/^Employee roster \(/)
  fireEvent.change(input, { target: { files: [new File(['csv'], 'employees.csv')] } })
  submit()
  expect(await screen.findByRole('alert')).toHaveTextContent('.xlsx file')
  expect(awardDirectory.create).not.toHaveBeenCalled()

  const invalid = new File(['missing columns'], 'people.xlsx')
  fireEvent.change(input, { target: { files: [invalid] } })
  submit()
  expect(await screen.findByRole('alert')).toHaveTextContent('Invalid employee workbook header.')
  expect(screen.getByLabelText('Event name')).toHaveValue('Digital Projects 2027')
  expect(vi.mocked(awardDirectory.create).mock.calls[0][2]).toBe(invalid)
  const corrected = new File(['employees'], 'roster.XLSX')
  fireEvent.change(input, { target: { files: [corrected] } })
  submit()
  await screen.findByLabelText('Preview path')
  expect(vi.mocked(awardDirectory.create).mock.calls[1][2]).toBe(corrected)
  expect(awardDirectory.save).not.toHaveBeenCalled()
})

it('sends independent employee and voting workbooks for a newly registered event', async () => {
  openEditor()
  fillIdentity()
  fireEvent.click(screen.getByText('Permission rosters', { selector: 'summary' }))
  expect(screen.getByRole('link', { name: /download the voting and scoring roster/i }))
    .toHaveAttribute('href', '/templates/award-voting-roster.xlsx')
  const employees = new File(['employees'], 'employees.xlsx')
  const voters = new File(['voters'], 'voters.xlsx')
  fireEvent.change(screen.getByLabelText(/^Employee roster \(/), { target: { files: [employees] } })
  fireEvent.change(screen.getByLabelText(/^Voting and scoring roster \(/), { target: { files: [voters] } })
  submit()
  await screen.findByLabelText('Preview path')
  expect(awardDirectory.create).toHaveBeenCalledWith(
    'digital-projects-2027', expect.objectContaining({ separateVotingRoster: true }), employees, voters,
  )
})

it('can replace or clear a roster selection when editing an existing draft', async () => {
  const cache = openEditor(olderRubricDraft('Delivery'))
  const rosterKey = ['award-workflow', 'organizer-1', 'older-rubric', 'roster']
  const otherKey = ['award-workflow', 'organizer-1', 'another-event', 'roster']
  cache.setQueryData(rosterKey, [])
  cache.setQueryData(otherKey, [])
  fireEvent.click(screen.getByText('Employee and HoD roster', { selector: 'summary' }))
  const input = screen.getByLabelText(/^Employee roster \(/)
  fireEvent.change(input, { target: { files: [new File(['old'], 'first.xlsx')] } })
  fireEvent.click(screen.getByRole('button', { name: 'Clear selected file' }))
  expect(screen.queryByRole('button', { name: 'Clear selected file' })).not.toBeInTheDocument()
  const file = new File(['staff'], 'updated.xlsx')
  fireEvent.change(input, { target: { files: [file] } })
  submit()
  await screen.findByLabelText('Preview path')
  expect(awardDirectory.save).toHaveBeenCalledWith('older-rubric', 7, expect.objectContaining({}), file)
  expect(awardDirectory.create).not.toHaveBeenCalled()
  expect(cache.getQueryState(rosterKey)?.isInvalidated).toBe(true)
  expect(cache.getQueryState(otherKey)?.isInvalidated).toBe(false)
})

it('registers a blank event with just its own track and preserves a manually selected URL', async () => {
  openEditor()
  const template = screen.getByLabelText(/registration template/i)
  const blankOption = screen.getByRole<HTMLOptionElement>('option', { name: /blank event/i })
  setValue(template, blankOption.value)
  expect(screen.queryByDisplayValue('Customer Values')).not.toBeInTheDocument()
  fillIdentity()
  const slug = screen.getByLabelText(/event url slug/i)
  setValue(slug, 'east-china')
  setValue(screen.getByLabelText(/^Event name$/i), 'East China Project Award')
  expect(slug).toHaveValue('east-china')
  openTracks()
  fireEvent.click(screen.getByRole('button', { name: /add track/i }))
  setValue(screen.getByRole('textbox', { name: /English name/i }), 'East China')
  setValue(screen.getByLabelText('English track description'), '   ')
  submit()
  expect(await screen.findByRole('alert')).toHaveTextContent(/description for East China/)
  expect(awardDirectory.create).not.toHaveBeenCalled()
  setValue(screen.getByLabelText(/^Organiser$/i), 'Local organiser')
  expect(screen.getByRole('alert')).toHaveTextContent(/description for East China/)
  setValue(screen.getByLabelText('Chinese track description'), '  表彰改善区域生产流程的项目。  ')
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  setValue(template, screen.getByRole<HTMLOptionElement>('option', { name: 'BD Digital Pioneer Award' }).value)
  const tracks = within(screen.getByText(/^Award tracks /, { selector: 'summary' }).closest('details')!)
  expect(tracks.getByDisplayValue('Customer Values')).toBeInTheDocument()
  expect(screen.queryByDisplayValue('East China')).not.toBeInTheDocument()
  setValue(template, blankOption.value)
  expect(screen.getByDisplayValue('East China')).toBeInTheDocument()
  submit()
  expect(await screen.findByLabelText('Preview path')).toHaveTextContent('/award-events/e/east-china')
  const [, definition] = vi.mocked(awardDirectory.create).mock.calls[0]
  expect(definition.tracks.map(track => track.name.en)).toEqual(['East China'])
  expect(definition.tracks[0].description).toEqual({ en: '', zh: '表彰改善区域生产流程的项目。' })
  expect(definition.forms.team ?? []).toHaveLength(0)
  expect(definition.forms.individual ?? []).toHaveLength(0)
  expect(definition).not.toHaveProperty('votingByType.team')
  expect(definition).not.toHaveProperty('criteriaByType')
})

it('previews the carousel image on creation and retries a failed upload against the same draft', async () => {
  const createUrl = vi.fn((file: File) => 'blob:' + file.name)
  const revokeUrl = vi.fn()
  const nativeUrl = globalThis.URL
  vi.stubGlobal('URL', Object.assign(class extends nativeUrl {}, { createObjectURL: createUrl, revokeObjectURL: revokeUrl }))
  try {
    vi.mocked(awardDirectory.image)
      .mockResolvedValueOnce({ id: 'cover-asset' })
      .mockRejectedValueOnce(new Error('Image upload failed'))
      .mockResolvedValueOnce({ id: 'reel-asset' })
    openEditor()
    setValue(screen.getByLabelText('Registration template'), 'blank')
    fillIdentity()
    openTracks()
    fireEvent.click(screen.getByRole('button', { name: /add track/i }))
    setValue(screen.getByRole('textbox', { name: /English name/i }), 'Innovation')
    setValue(screen.getByLabelText('English track description'), 'Innovation projects')
    const cover = new File(['cover'], 'cover.png', { type: 'image/png' })
    const banner = new File(['banner'], 'banner.png', { type: 'image/png' })
    const roster = new File(['staff'], 'employees.xlsx')
    fireEvent.change(screen.getByLabelText('Event card cover'), { target: { files: [cover] } })
    fireEvent.change(screen.getByLabelText('Homepage carousel background'), { target: { files: [banner] } })
    fireEvent.change(screen.getByLabelText(/^Employee roster \(/), { target: { files: [roster] } })
    expect(screen.getByRole('img', { name: 'Homepage carousel background preview' })).toHaveAttribute('src', 'blob:banner.png')
    submit()

    expect(await screen.findByRole('alert')).toHaveTextContent('Image upload failed')
    expect(awardDirectory.create).toHaveBeenCalledOnce()
    expect(vi.mocked(awardDirectory.create).mock.calls[0][2]).toBe(roster)
    expect(awardDirectory.save).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Event URL slug')).toHaveAttribute('readonly')
    setValue(screen.getByLabelText('Event name'), 'Updated Projects')
    expect(screen.getByLabelText('Event URL slug')).toHaveValue('digital-projects-2027')
    submit()

    await screen.findByLabelText('Preview path')
    expect(awardDirectory.create).toHaveBeenCalledOnce()
    expect(awardDirectory.image).toHaveBeenCalledTimes(3)
    expect(awardDirectory.image).toHaveBeenNthCalledWith(1, 'digital-projects-2027', 'cover', cover)
    expect(awardDirectory.image).toHaveBeenNthCalledWith(3, 'digital-projects-2027', 'background', banner)
    expect(awardDirectory.save).toHaveBeenCalledWith('digital-projects-2027', 7, expect.objectContaining({
      title: { en: 'Updated Projects' }, coverImageId: 'cover-asset', backgroundImageId: 'reel-asset',
    }))
    expect(revokeUrl).toHaveBeenCalledWith('blob:banner.png')
  } finally {
    vi.unstubAllGlobals()
  }
})

it('submits only the enabled nomination type and its rules after an organiser changes the template', async () => {
  openEditor()
  fillIdentity()
  setValue(screen.getByLabelText(/^Nomination type$/i), 'team')
  submit()
  await screen.findByLabelText('Preview path')
  const [, definition] = vi.mocked(awardDirectory.create).mock.calls[0]
  expect(definition.nominationType).toBe('team')
  expect(Object.keys(definition.forms)).toEqual(['team'])
  expect(definition).toMatchObject({ votingByType: { team: { scope: 'track', limit: 5 } } })
  expect(definition).not.toHaveProperty('votingByType.individual')
  expect(definition).not.toHaveProperty('criteriaByType')
})

it('keeps a duplicate track name in the editor for correction before sending a draft', async () => {
  openEditor()
  fillIdentity()
  openTracks()
  const track = screen.getByDisplayValue('Innovation Breakthrough')
  setValue(track, 'Customer Values')
  submit()
  expect(await screen.findByRole('alert')).toHaveTextContent(/track/i)
  expect(awardDirectory.create).not.toHaveBeenCalled()
  setValue(track, 'Innovation')
  submit()
  await screen.findByLabelText('Preview path')
  expect(vi.mocked(awardDirectory.create).mock.calls[0][1].tracks.map(row => row.name.en)).toContain('Innovation')
})

it('edits the saved activity by its slug and version, retaining track identity, custom fields and assets', async () => {
  const draft = eventFrom('existing-award', {
    title: { en: 'Quality Award', zh: '质量奖' }, organizer: 'Quality', nominationType: 'team', poolMode: 'separate',
    tracks: [{ id: 'quality', name: { en: 'Process quality', zh: '质量' }, description: { en: 'Quality work' } }],
    timezone: 'Asia/Shanghai', windows: { nomination: { opensAt: '2027-01-03T01:00:00Z', closesAt: '2027-01-10T10:00:00Z' } },
    forms: { team: [{ key: 'proof', label: 'Evidence', type: 'select', required: true, options: ['Design', 'Process'] }] },
    criteria: [{ label: 'Delivery', weight: 100 }], voting: { votesPerPool: 4, allowWithdrawal: false, sameDepartmentLimit: 0 },
    coverImageId: 'existing-cover', backgroundImageId: 'existing-background',
  })
  openEditor(draft)
  expect(screen.queryByLabelText(/registration template/i)).not.toBeInTheDocument()
  openTracks()
  setValue(screen.getByDisplayValue('Process quality'), 'Production quality')
  submit()
  await screen.findByLabelText('Preview path')
  expect(awardDirectory.save).toHaveBeenCalledOnce()
  const [slug, version, definition] = vi.mocked(awardDirectory.save).mock.calls[0]
  expect(slug).toBe(draft.slug)
  expect(version).toBe(draft.version)
  expect(definition).toMatchObject({
    nominationType: 'team', forms: draft.definition.forms, voting: draft.definition.voting, criteria: draft.definition.criteria,
    coverImageId: 'existing-cover', backgroundImageId: 'existing-background',
    tracks: [{ id: 'quality', name: { en: 'Production quality', zh: '质量' }, description: { en: 'Quality work' } }],
  })
  expect(Date.parse(definition.windows.nomination!.opensAt)).toBe(Date.parse('2027-01-03T01:00:00Z'))
  expect(draft.definition.tracks[0].name.en).toBe('Process quality')
  expect(awardDirectory.create).not.toHaveBeenCalled()
  expect(awardDirectory.image).not.toHaveBeenCalled()
})

it('keeps older tracks without descriptions while requiring one for each added track', async () => {
  const draft = eventFrom('older-draft', {
    title: { en: 'Existing award' }, organizer: 'Local', nominationType: 'individual', poolMode: 'separate',
    tracks: [{ id: 'existing', name: { en: 'Existing track' } }], timezone: 'Asia/Shanghai', windows: {}, forms: {},
  })
  openEditor(draft)
  openTracks()
  fireEvent.click(screen.getByRole('button', { name: /add track/i }))
  const second = within(screen.getByRole('group', { name: 'Track 2' }))
  setValue(second.getByLabelText(/English name/), 'Delivery')
  submit()
  expect(await screen.findByRole('alert')).toHaveTextContent(/description for Delivery/)
  expect(awardDirectory.save).not.toHaveBeenCalled()
  setValue(second.getByLabelText('English track description'), 'Smarter handovers between shifts.')
  submit()
  await screen.findByLabelText('Preview path')
  const { tracks } = vi.mocked(awardDirectory.save).mock.calls[0][2]
  expect(tracks[0].id).toBe('existing')
  expect(tracks[0].description).toBeUndefined()
  expect(tracks[1].description?.en).toBe('Smarter handovers between shifts.')
})

function olderRubricDraft(secondLabel: string) {
  return eventFrom('older-rubric', {
    title: { en: 'Earlier award' }, organizer: 'Quality', nominationType: 'team', poolMode: 'separate',
    tracks: [{ id: 'process', name: { en: 'Process' } }, { id: 'product', name: { en: 'Product' } }],
    timezone: 'Asia/Shanghai', windows: {}, forms: {}, criteria: [], criteriaByType: { team: {
      process: [{ label: 'Delivery', weight: 100 }], product: [{ label: secondLabel, weight: 100 }],
    } },
  })
}

it('consolidates matching criteria from an older draft without changing labels, order or weights', async () => {
  openEditor(olderRubricDraft('Delivery'))
  fireEvent.click(screen.getByText('Scoring rules', { selector: 'summary' }))
  expect(screen.getAllByLabelText(/^Criterion name/)).toHaveLength(1)
  expect(screen.getByLabelText(/^Criterion name/)).toHaveValue('Delivery')
  submit()
  await screen.findByLabelText('Preview path')
  const [, , definition] = vi.mocked(awardDirectory.save).mock.calls[0]
  expect(definition.criteria).toEqual([{ label: 'Delivery', weight: 100 }])
  expect(definition).not.toHaveProperty('criteriaByType')
})

it('asks the organiser to resolve different legacy rubrics before saving a single editable rubric', async () => {
  openEditor(olderRubricDraft('Impact'), '#scoring')
  const choice = screen.getByLabelText('Choose a rubric from this draft or start a new one')
  expect(choice.closest('details')).toHaveAttribute('open')
  expect(choice).toHaveFocus()
  submit()
  expect(awardDirectory.save).not.toHaveBeenCalled()
  const product = within(choice).getByRole<HTMLOptionElement>('option', { name: 'Team · Product' })
  setValue(choice, product.value)
  expect(screen.getByLabelText(/^Criterion name/)).toHaveValue('Impact')
  setValue(screen.getByLabelText(/^Criterion name/), 'Measured impact')
  submit()
  await screen.findByLabelText('Preview path')
  const [, , definition] = vi.mocked(awardDirectory.save).mock.calls[0]
  expect(definition.criteria).toEqual([{ label: 'Measured impact', weight: 100 }])
  expect(definition).not.toHaveProperty('criteriaByType')
})

it('keeps an existing translation while editing the other and rejects removing both', async () => {
  const draft = eventFrom('bilingual-draft', {
    title: { en: 'Safety award' }, organizer: 'Local', nominationType: 'team', poolMode: 'separate',
    tracks: [{ id: 'safety', name: { en: 'Safety' }, description: { en: 'Safer shifts', zh: '提升作业安全' } }],
    timezone: 'Asia/Shanghai', windows: {}, forms: {},
  })
  openEditor(draft)
  openTracks()
  const en = screen.getByLabelText('English track description')
  const zh = screen.getByLabelText('Chinese track description')
  expect(en).toHaveValue('Safer shifts')
  expect(zh).toHaveValue('提升作业安全')
  setValue(en, '')
  setValue(zh, ' ')
  submit()
  expect(await screen.findByRole('alert')).toHaveTextContent(/description for Safety/)
  setValue(zh, '提升作业安全')
  setValue(en, 'Safer shift handovers')
  expect(zh).toHaveValue('提升作业安全')
  submit()
  await screen.findByLabelText('Preview path')
  expect(vi.mocked(awardDirectory.save).mock.calls[0][2].tracks[0].description)
    .toEqual({ en: 'Safer shift handovers', zh: '提升作业安全' })
})

it('keeps a failed registration editable and previews only after a successful retry', async () => {
  vi.mocked(awardDirectory.create).mockRejectedValueOnce(new Error('This event URL is already in use.'))
  openEditor()
  fillIdentity()
  submit()
  expect(await screen.findByRole('alert')).toHaveTextContent('This event URL is already in use.')
  expect(screen.getByLabelText(/^Event name$/i)).toHaveValue('Digital Projects 2027')
  expect(screen.queryByLabelText('Preview path')).not.toBeInTheDocument()
  setValue(screen.getByLabelText(/event url slug/i), 'digital-projects-2027-west')
  expect(screen.getByRole('alert')).toHaveTextContent('This event URL is already in use.')
  submit()
  await waitFor(() => expect(screen.getByLabelText('Preview path')).toHaveTextContent('/award-events/e/digital-projects-2027-west'))
  expect(awardDirectory.create).toHaveBeenCalledTimes(2)
})

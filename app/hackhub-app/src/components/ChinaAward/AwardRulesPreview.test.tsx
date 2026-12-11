import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { AwardDefinition } from '../../services/awardDirectoryService'
import { AwardRulesPreview } from './AwardRulesPreview'
import { createBdRegistrationTemplate } from './bdRegistrationTemplate'
import { createRbcnRegistrationTemplate } from './rbcnRegistrationTemplate'

const legacyDraft: AwardDefinition = {
  title: { en: 'Existing award' }, organizer: 'Quality', nominationType: 'team', poolMode: 'separate',
  tracks: [{ id: 'process', name: { en: 'Process quality' } }], timezone: 'Asia/Shanghai', windows: {}, forms: {},
}

// jsdom does not implement native modal open/close.
const prototype = HTMLDialogElement.prototype
beforeAll(() => {
  Object.defineProperties(prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; this.dispatchEvent(new Event('close')) } },
  })
})
afterAll(() => {
  Reflect.deleteProperty(prototype, 'showModal')
  Reflect.deleteProperty(prototype, 'close')
})

function preview(name: string | RegExp) {
  fireEvent.click(screen.getByRole('button', { name }))
  return within(screen.getByRole('dialog'))
}

it('previews creator-only short text for the event creator and keeps a separate public title', () => {
  const definition: AwardDefinition = { ...legacyDraft, forms: { team: [
    { key: 'team_name', type: 'text', label: 'Team name', required: true, ownerOnly: true },
    { key: 'description', type: 'text', label: 'Public description', required: false },
  ] } }
  const view = render(<AwardRulesPreview definition={definition} locale="en" />)
  const form = preview(/team.*preview form/i)
  expect(form.queryByLabelText('Team name *')).not.toBeInTheDocument()
  expect(form.getByLabelText('Public description')).toBeInTheDocument()
  expect(form.getByLabelText('Nomination title')).toBeRequired()
  view.rerender(<AwardRulesPreview definition={definition} locale="en" owner />)
  expect(form.getByLabelText('Team name *')).toBeRequired()
  expect(form.getByLabelText('Nomination title')).toBeRequired()
})

it('shows RBCN writing guidance only in the selected language and updates it with the award category', () => {
  const definition = { ...legacyDraft, ...createRbcnRegistrationTemplate() }
  const fields = definition.forms.team!
  const backgroundField = fields.find(field => field.key === 'background')!
  const achievementsField = fields.find(field => field.key === 'achievements')!
  const customer = definition.tracks[0].description!
  const delivery = definition.tracks[1].description!
  const view = render(<AwardRulesPreview definition={definition} locale="en" />)
  const form = preview(/team.*preview form/i)
  expect(form.getByLabelText('Team Coordinator')).toHaveAttribute('readonly')
  expect(form.getByLabelText('Core Team Members *')).toHaveAttribute('placeholder',
    'Type @ to search for employees. Separate multiple members with ";", or enter names and departments directly.')
  const background = form.getByRole('textbox', { name: /Background & Goals/ })
  const achievements = form.getByRole('textbox', { name: /Key Achievements/ })
  expect(background).toHaveAttribute('placeholder', backgroundField.help)
  expect(achievements).toHaveAttribute('placeholder', achievementsField.help)
  expect(background).toHaveValue('')
  expect(form.getByText('Up to 300 words')).toBeVisible()
  const values = form.getByRole('textbox', { name: /Values in Action/ })
  expect(values).toHaveAccessibleName('Values in Action (Customer Values & Win-win) *')
  expect(values).toHaveAttribute('placeholder', customer.en)
  fireEvent.change(form.getByLabelText('Award Category'), { target: { value: 'delivery' } })
  expect(values).toHaveAccessibleName('Values in Action (Deliver Mission / Commitment) *')
  expect(values).toHaveAttribute('placeholder', delivery.en)
  expect(form.getByLabelText('Supporting Attachment')).toHaveAttribute('accept', '.pdf,.md,.txt')

  // Previously saved forms can lack the Chinese translation for a built-in prompt.
  const savedDefinition = { ...definition, forms: { team: fields.map(field =>
    field.key === 'background' ? { ...field, helpZh: undefined } : field) } }
  view.rerender(<AwardRulesPreview definition={savedDefinition} locale="zh" />)
  expect(form.getByLabelText('提名赛道')).toHaveValue('delivery')
  expect(form.getByLabelText('Core Team Members *')).toHaveAttribute('placeholder',
    '输入 @ 搜索员工，多位成员用 “;” 分隔，或直接输入姓名和部门。')
  expect(background).toHaveAttribute('placeholder', backgroundField.helpZh)
  expect(achievements).toHaveAttribute('placeholder', achievementsField.helpZh)
  expect(values).toHaveAccessibleName('Values in Action（使命必达） *')
  expect(values).toHaveAttribute('placeholder', delivery.zh)

  const legacyForm = { ...savedDefinition, forms: { team: fields.map(field => ({ ...field, guidanceByTrack: undefined })) } }
  view.rerender(<AwardRulesPreview definition={legacyForm} locale="zh" />)
  expect(values).toHaveAccessibleName(/Concrete cases demonstrating the core culture/)
  expect(values).toHaveAttribute('placeholder', delivery.zh)
})

it('shows localized attachment instructions under the field and falls back when the track has no override', () => {
  const definition: AwardDefinition = {
    ...legacyDraft,
    tracks: [...legacyDraft.tracks, { id: 'delivery', name: { en: 'Delivery' } }],
    forms: { team: [{ key: 'attachment', type: 'attachment', label: 'Supporting Attachment', required: false,
      help: 'Upload a summary.', helpZh: '请上传摘要。',
      guidanceByTrack: { process: { help: 'Include the process results.', helpZh: '请附上流程结果。' } },
    }] },
  }
  const view = render(<AwardRulesPreview definition={definition} locale="en" />)
  const form = preview(/team.*preview form/i)
  const input = form.getByLabelText('Supporting Attachment')
  expect(input).toHaveAccessibleDescription('Include the process results.')
  expect(form.getByText('Include the process results.')).toHaveClass('workflow-field-guidance')
  view.rerender(<AwardRulesPreview definition={definition} locale="zh" />)
  expect(input).toHaveAccessibleDescription('请附上流程结果。')
  fireEvent.change(form.getByLabelText('提名赛道'), { target: { value: 'delivery' } })
  expect(input).toHaveAccessibleDescription('请上传摘要。')
})

it('distinguishes the two BD voting pools and attaches required and optional materials to the right form', () => {
  render(<AwardRulesPreview definition={{ ...legacyDraft, ...createBdRegistrationTemplate() }} locale="zh" />)
  expect(screen.getByText('团队', { selector: 'b' }).parentElement).toHaveTextContent(/^团队 · 每个赛道最多 5 票$/)
  expect(screen.getByText('个人', { selector: 'b' }).parentElement).toHaveTextContent(/^个人 · 所有赛道合计最多 5 票$/)
  const team = preview(/团队.*预览表单/)
  expect(team.getByLabelText('Project Name *')).toBeRequired()
  expect(team.getByLabelText(/Achievement Summary/)).toHaveAttribute('readonly')
  expect(team.getByText('最多 200 词')).toBeVisible()
  expect(team.getByLabelText('Supporting Attachment')).toBeDisabled()
  expect(team.getByPlaceholderText('输入 @ 搜索员工，多位成员用 “;” 分隔，或直接输入姓名和部门。')).toBeDisabled()
  expect(team.queryByLabelText('提名名称')).not.toBeInTheDocument()
  expect(team.getAllByRole('button')).toHaveLength(1)
  fireEvent.click(team.getByRole('button', { name: '关闭预览' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: /团队.*预览表单/ })).toHaveFocus()
  const individual = preview(/个人.*预览表单/)
  expect(individual.getByLabelText('Personal Photo *')).toBeDisabled()
  expect(individual.getByLabelText('Tags')).not.toBeRequired()
  expect(individual.getByLabelText('提名名称')).toBeRequired()
  expect(individual.queryByLabelText(/Project Name/)).not.toBeInTheDocument()
})

it('shows the actual shared weighting once across all tracks and nomination types', () => {
  render(<AwardRulesPreview definition={{ ...legacyDraft, ...createBdRegistrationTemplate() }} locale="en" />)
  const rubric = within(screen.getByRole('heading', { name: 'Scoring criteria' }).closest('section')!)
  expect(rubric.getByText('7:3')).toBeVisible()
  expect(rubric.queryByRole('list')).not.toBeInTheDocument()
  expect(rubric.getAllByRole('heading')).toHaveLength(1)
})

it('collapses different historical criterion names with the same 40/30/30 weighting into a single ratio', () => {
  const criteria = [{ label: 'Impact', weight: 40 }, { label: 'Insight', weight: 30 }, { label: 'Growth', weight: 30 }]
  const definition: AwardDefinition = {
    ...legacyDraft, nominationType: 'both', criteriaByType: {
      team: { process: criteria }, individual: { process: criteria.map(row => ({ ...row, label: 'Personal ' + row.label })) },
    },
  }
  const view = render(<AwardRulesPreview definition={definition} locale="en" />)
  const scoring = screen.getByRole('heading', { name: 'Scoring criteria' }).closest('section')!
  expect(scoring.querySelectorAll('p')).toHaveLength(1)
  expect(scoring).toHaveTextContent('Weighting · 4:3:3')
  expect(scoring).not.toHaveTextContent(/example|process|impact/i)

  // When historical forms really differ, one example is not the rubric for every nominee.
  view.rerender(<AwardRulesPreview definition={{ ...definition, criteriaByType: {
    team: { process: criteria }, individual: { process: [{ label: 'Contribution', weight: 100 }] },
  } }} locale="en" />)
  expect(scoring.querySelectorAll('p')).toHaveLength(1)
  expect(scoring).toHaveTextContent('Example weighting · 4:3:3 (historical scoring forms vary)')
  expect(scoring).not.toHaveTextContent(/team|individual|process/i)
})

it('renders an older draft without inventing rules, and still displays its existing shared policy and rubric', () => {
  const view = render(<AwardRulesPreview definition={legacyDraft} locale="en" />)
  expect(screen.getByRole('heading', { name: 'Nomination requirements' })).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Scoring criteria' })).not.toBeInTheDocument()
  view.rerender(<AwardRulesPreview definition={{
    ...legacyDraft, voting: { votesPerPool: 1, allowWithdrawal: false, sameDepartmentLimit: 0 },
    criteria: [{ label: 'Project impact', weight: 100 }],
    forms: { team: [{ key: 'proof', label: 'Evidence source', type: 'select', options: ['Design', 'Process'], required: false }] },
  }} locale="en" />)
  expect(screen.getByText('Up to 1 vote per track')).toBeVisible()
  expect(screen.queryByText(/withdrawal/i)).not.toBeInTheDocument()
  expect(screen.getByText('100%')).toBeVisible()
  expect(screen.queryByRole('button', { name: /Individual/ })).not.toBeInTheDocument()
  const form = preview(/Team.*Preview form/)
  expect(form.getByLabelText('Evidence source')).not.toBeRequired()
  expect(form.getByRole('option', { name: 'Design' })).toBeInTheDocument()
  expect(form.getByRole('option', { name: 'Process' })).toBeInTheDocument()
})

it('opens the standard fields even for an individual-only activity without custom materials', () => {
  render(<AwardRulesPreview definition={{ ...legacyDraft, nominationType: 'individual' }} locale="en" />)
  expect(screen.queryByRole('button', { name: /Team/ })).not.toBeInTheDocument()
  const form = preview(/Individual.*Preview form/)
  expect(form.getByRole('option', { name: 'Process quality' })).toBeInTheDocument()
  expect(form.getByLabelText('Nomination title')).toHaveAttribute('readonly')
  expect(form.queryByRole('button', { name: /submit/i })).not.toBeInTheDocument()
})

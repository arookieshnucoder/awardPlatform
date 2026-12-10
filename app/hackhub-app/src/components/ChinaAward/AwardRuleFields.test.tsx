import { useState } from 'react'
import { MantineProvider } from '@mantine/core'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { AwardDefinition, NominationType } from '../../services/awardDirectoryService'
import { AwardRuleFields } from './AwardRuleFields'
import { prepareRules } from './registrationRules'

const originalTrack = { id: 'customer', name: { en: 'Customer Values', zh: '客户价值' }, description: { en: 'Impact for customers' } }

function Draft({ type }: { type: NominationType }) {
  const [tracks, onTracksChange] = useState<AwardDefinition['tracks']>([originalTrack])
  const [forms, onFormsChange] = useState<AwardDefinition['forms']>({
    individual: [{ key: 'summary', label: 'Summary', type: 'richText', required: false, maxWords: 250 }],
  })
  const [criteria, onCriteriaChange] = useState<NonNullable<AwardDefinition['criteria']>>([])
  return <MantineProvider env="test">
    <AwardRuleFields locale="en" {...{ type, tracks, onTracksChange, forms, onFormsChange, criteria, onCriteriaChange }} />
    <pre data-testid="draft">{JSON.stringify({ tracks, forms, criteria })}</pre>
  </MantineProvider>
}

const saved = (): Pick<AwardDefinition, 'tracks' | 'forms' | 'criteria'> => JSON.parse(screen.getByTestId('draft').textContent!)

describe('AwardRuleFields', () => {
  it('keeps IDs, translations and descriptions when renaming tracks and keeps at least one track', () => {
    render(<Draft type="team" />)
    const track = within(screen.getByRole('group', { name: 'Track 1' }))
    expect(track.getByRole('button', { name: 'Remove track' })).toBeDisabled()
    fireEvent.change(track.getByLabelText('English name', { exact: false }), { target: { value: 'Customer impact' } })
    expect(saved().tracks[0]).toEqual({ ...originalTrack, name: { en: 'Customer impact', zh: '客户价值' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add track' }))
    expect(saved().tracks[1].id).toMatch(/^[a-z][a-z0-9_]{0,63}$/)
    fireEvent.click(track.getByRole('button', { name: 'Remove track' }))
    expect(saved().tracks).toHaveLength(1)
    expect(saved().tracks[0].id).not.toBe('customer')
  })

  it('edits independent nomination forms through type switches and preserves literal punctuation in choice labels', () => {
    const view = render(<Draft type="both" />)
    const team = within(screen.getByRole('group', { name: 'Team nomination form' }))
    fireEvent.click(team.getByRole('button', { name: 'Add field' }))
    fireEvent.change(team.getByLabelText(/Field label/), { target: { value: 'Project, scope | area' } })
    fireEvent.change(team.getByLabelText('Word limit (optional)'), { target: { value: '120' } })
    const originalKey = saved().forms.team![0].key
    const privateAnswer = team.getByRole('checkbox', { name: 'Event creator only' })
    expect(privateAnswer).not.toBeChecked()
    expect(privateAnswer).toHaveAccessibleDescription(/only the event creator sees this answer/)
    fireEvent.click(privateAnswer)
    expect(saved().forms.team![0].ownerOnly).toBe(true)
    fireEvent.change(team.getByLabelText('Answer type'), { target: { value: 'select' } })
    expect(team.queryByRole('checkbox', { name: 'Event creator only' })).not.toBeInTheDocument()
    fireEvent.click(team.getByLabelText('Required'))
    fireEvent.change(team.getByLabelText(/Choice 1/), { target: { value: 'Research, development' } })
    fireEvent.click(team.getByRole('button', { name: 'Add choice' }))
    fireEvent.change(team.getByLabelText(/Choice 2/), { target: { value: 'Operations | logistics' } })
    const expected = { key: originalKey, label: 'Project, scope | area', type: 'select', required: true,
      options: ['Research, development', 'Operations | logistics'] }
    expect(saved().forms.team).toEqual([expected])
    view.rerender(<Draft type="individual" />)
    expect(screen.queryByRole('group', { name: 'Team nomination form' })).not.toBeInTheDocument()
    expect(saved().forms.individual![0]).toMatchObject({ key: 'summary', maxWords: 250 })
    view.rerender(<Draft type="both" />)
    expect(saved().forms.team).toEqual([expected])
    const fieldSummary = screen.getByText('Project, scope | area · Single choice · Required')
    fireEvent.click(fieldSummary)
    fireEvent.click(screen.getByRole('button', { name: 'Remove choice 1' }))
    expect(saved().forms.team![0].options).toEqual(['Operations | logistics'])
    fireEvent.click(within(screen.getByRole('group', { name: 'Team nomination form' })).getByRole('button', { name: 'Remove field' }))
    expect(saved().forms.team).toEqual([])
  })

  it('uses remaining weight for a new criterion and recalculates the total after edits or removal', () => {
    render(<Draft type="individual" />)
    fireEvent.click(screen.getByRole('button', { name: 'Add criterion' }))
    fireEvent.change(screen.getByLabelText(/Criterion name/), { target: { value: 'Customer impact' } })
    fireEvent.change(screen.getByLabelText(/Weight \(%\)/), { target: { value: '40' } })
    expect(screen.getByText('Total weight 40% / 100%')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Add criterion' }))
    expect(saved().criteria?.map((c) => c.weight)).toEqual([40, 60])
    expect(screen.getByText('Total weight 100% / 100%')).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('group', { name: 'Criterion 1' })).getByRole('button', { name: 'Remove criterion' }))
    expect(screen.getByText('Total weight 60% / 100%')).toBeInTheDocument()
  })

  it('saves editable attachment prompts in both languages and for the selected track', () => {
    render(<Draft type="team" />)
    const form = within(screen.getByRole('group', { name: 'Team nomination form' }))
    fireEvent.click(form.getByRole('button', { name: 'Add field' }))
    fireEvent.change(form.getByLabelText('Field label', { exact: false }), { target: { value: 'Supporting Attachment' } })
    fireEvent.change(form.getByLabelText('Answer type'), { target: { value: 'attachment' } })
    fireEvent.change(form.getByLabelText('Input prompt (Chinese)'), { target: { value: ' 请上传佐证。 ' } })
    fireEvent.change(form.getByLabelText('Input prompt (English)'), { target: { value: ' Upload evidence. ' } })
    fireEvent.click(form.getByText('Track-specific guidance (optional)'))
    fireEvent.change(form.getByLabelText('Track input prompt (Chinese)'), { target: { value: ' 提供客户资料。 ' } })
    fireEvent.change(form.getByLabelText('Track input prompt (English)'), { target: { value: ' Include customer evidence. ' } })
    expect(form.queryByLabelText('Parenthetical label (English)')).not.toBeInTheDocument()
    const definition = prepareRules({ ...saved(), nominationType: 'team', poolMode: 'separate' }, 'en')
    expect(definition.forms.team?.[0]).toMatchObject({
      type: 'attachment', help: 'Upload evidence.', helpZh: '请上传佐证。',
      guidanceByTrack: { customer: { help: 'Include customer evidence.', helpZh: '提供客户资料。' } },
    })
  })
})

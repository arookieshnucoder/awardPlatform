import { DIGITAL_PIONEER_RUBRIC, getDigitalPioneerTracks } from '../../config/digitalPioneer'
import { translateUiText } from '../../contexts/uiTranslations'
import { individualAnswerHeadings, teamAnswerHeadings } from '../../lib/nominationFormatting'
import type { RegistrationRules } from './registrationRules'

// Use the same stable category IDs as the BD directory entry, independently of its event ID.
const trackIds: Record<string, string> = {
  'Customer Values': 'customer',
  'Innovation Breakthrough': 'innovation',
  'Collaboration to Win': 'collaboration',
}

/** Build a fresh, editable BD starting point for an independent award edition. */
export function createBdRegistrationTemplate(): RegistrationRules {
  return {
    nominationType: 'both',
    poolMode: 'separate',
    tracks: getDigitalPioneerTracks('individual').map((track) => ({
      id: trackIds[track.value],
      name: { en: track.label, zh: track.labelZh },
      description: { en: track.description, zh: translateUiText(track.description) },
    })),
    forms: {
      team: [
        { key: 'project_name', label: 'Project Name', type: 'text', required: true },
        { key: 'team_photo', label: 'Team Photo', type: 'image', required: true },
        { key: 'core_members', label: 'Core Team Members', type: 'members', required: true },
        { key: 'achievement_summary', label: teamAnswerHeadings[0], type: 'richText', required: true, maxWords: 200 },
        { key: 'business_impact', label: 'Details of Your Team Achievement and Business Impact', type: 'richText', required: true },
        { key: 'culture', label: 'How Your Team Demonstrates the Values of the Selected Category', type: 'richText', required: true },
        { key: 'attachment', label: 'Supporting Attachment', type: 'attachment', required: false },
      ],
      individual: [
        { key: 'personal_photo', label: 'Personal Photo', type: 'image', required: true },
        { key: 'executive_summary', label: individualAnswerHeadings[0], type: 'richText', required: true },
        { key: 'business_impact', label: 'Details of Your Core Achievement and Business Impact (Including Financial Figures)', type: 'richText', required: true },
        { key: 'culture', label: 'How You Demonstrate the Values of the Selected Category', type: 'richText', required: true },
        { key: 'tags', label: 'Tags', type: 'text', required: false },
        { key: 'attachment', label: 'Supporting Attachment', type: 'attachment', required: false },
      ],
    },
    votingByType: {
      team: { scope: 'track', limit: 5, allowWithdrawal: true },
      individual: { scope: 'event', limit: 5, allowWithdrawal: true },
    },
    criteria: DIGITAL_PIONEER_RUBRIC.map(({ key, name, nameZh, weight, description }) => ({
      label: name, labelZh: nameZh, weight,
      description: { en: description, zh: key === 'behavior' ? '被提名人的实际行动在多大程度上体现了所选奖项的评选标准。'
        : '成果的影响范围、佐证及持续性。' },
    })),
  }
}

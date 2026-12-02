import { describe, expect, it } from 'vitest'
import { DIGITAL_PIONEER_RUBRIC, getDigitalPioneerTracks } from '../../config/digitalPioneer'
import { createBdRegistrationTemplate } from './bdRegistrationTemplate'

describe('BD registration template', () => {
  it('uses the three BD categories for both nomination types with separate award pools', () => {
    const template = createBdRegistrationTemplate()
    expect(template.nominationType).toBe('both')
    expect(template.poolMode).toBe('separate')
    expect(template.tracks.map((track) => track.id)).toEqual(['customer', 'innovation', 'collaboration'])
    expect(template.tracks.map((track) => track.name))
      .toEqual(getDigitalPioneerTracks('individual').map((track) => ({ en: track.label, zh: track.labelZh })))
    expect(template.tracks.map((track) => track.description?.en)).toEqual(getDigitalPioneerTracks('individual').map((track) => track.description))
    expect(template.tracks.map((track) => track.description?.zh)).toEqual([
      '将深刻的客户洞察转化为真实、持久的价值。',
      '挑战现状，大胆验证，以实际成果证明创新。',
      '打破边界，共担责任，将协同行动转化为共同成功。',
    ])
    expect(template).not.toHaveProperty('windows')
    expect(template).not.toHaveProperty('organizer')
  })

  it('keeps the two nomination forms distinct and attachments optional', () => {
    const { team, individual } = createBdRegistrationTemplate().forms
    expect(team).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'project_name', type: 'text', required: true }),
      expect.objectContaining({ key: 'core_members', type: 'members', required: true }),
      expect.objectContaining({ key: 'achievement_summary', required: true, maxWords: 200 }),
      expect.objectContaining({ key: 'team_photo', type: 'image', required: true }),
    ]))
    expect(individual).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'executive_summary', type: 'richText', required: true }),
      expect.objectContaining({ key: 'tags', required: false }),
      expect.objectContaining({ key: 'personal_photo', type: 'image', required: true }),
    ]))
    expect(individual?.some((field) => field.type === 'members')).toBe(false)
    for (const form of [team!, individual!]) {
      expect(new Set(form.map((field) => field.key)).size).toBe(form.length)
      expect(form.filter((field) => field.type === 'attachment')).toEqual([
        expect.objectContaining({ required: false }),
      ])
    }
  })

  it('allocates team votes per track and individual votes across the award', () => {
    const template = createBdRegistrationTemplate()
    expect(template.votingByType).toEqual({
      team: { limit: 5, scope: 'track', allowWithdrawal: true },
      individual: { limit: 5, scope: 'event', allowWithdrawal: true },
    })
    expect(template.voting).toBeUndefined()
  })

  it('seeds the common BD rubric once for the entire activity', () => {
    const template = createBdRegistrationTemplate()
    expect(template.criteria).toEqual(DIGITAL_PIONEER_RUBRIC.map(({ name, nameZh, weight, description }) => ({
      label: name, labelZh: nameZh, weight, description: { en: description, zh: expect.any(String) },
    })))
    expect(template).not.toHaveProperty('criteriaByType')
  })

  it('isolates edits to each registration and each nomination type', () => {
    const first = createBdRegistrationTemplate()
    const second = createBdRegistrationTemplate()
    first.tracks[0].name.en = 'Edited'
    first.forms.team![0].label = 'Edited'
    first.criteria![0].weight = 90
    expect(second.tracks[0].name.en).toBe('Customer Values')
    expect(second.forms.team![0].label).toBe('Project Name')
    expect(second.criteria?.[0].weight).toBe(70)
    expect(DIGITAL_PIONEER_RUBRIC[0].weight).toBe(70)
  })
})

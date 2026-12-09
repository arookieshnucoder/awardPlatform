import type { AwardDefinition, AwardField, EntryKind, Locale, NominationType, ScoreCriterion, TrackFieldGuidance } from '../../services/awardDirectoryService'

export type RegistrationRules = Pick<AwardDefinition, 'nominationType' | 'allowMultipleNominations' | 'poolMode' | 'tracks' | 'forms' | 'voting' | 'scoringEnabled' | 'criteria' | 'votingByType'>
export class RegistrationIssue extends Error {
  readonly section: string
  constructor(section: string, message: string) { super(message); this.section = section }
}
export const entryKinds = (type: NominationType): EntryKind[] => type === 'both' ? ['team', 'individual'] : [type]
export const kindLabel = (type: EntryKind, locale: Locale) =>
  type === 'team' ? (locale === 'zh' ? '团队' : 'Team') : (locale === 'zh' ? '个人' : 'Individual')

export function nominationCharacterCeiling(field: AwardField) {
  return field.type === 'text' && (field.key === 'project_name' || field.key === 'team_name') ? 170 : 27_200
}

export function supportsFieldPrompts(type: AwardField['type']) {
  return type === 'richText' || type === 'attachment'
}

export function nominationFieldLabel(field: AwardField, trackId: string, locale: Locale) {
  const guidance = field.type === 'richText' ? field.guidanceByTrack?.[trackId] : undefined
  const suffix = (locale === 'zh' ? guidance?.labelSuffixZh || guidance?.labelSuffix : guidance?.labelSuffix || guidance?.labelSuffixZh)?.trim()
  if (!suffix) return field.label
  const label = field.label.replace(/\s*(?:\([^()]*\)|（[^（）]*）)\s*$/u, '').trimEnd()
  return locale === 'zh' ? `${label}（${suffix}）` : `${label} (${suffix})`
}

function prepareTrackGuidance(field: AwardField, tracks: RegistrationRules['tracks']) {
  if (!supportsFieldPrompts(field.type) || !field.guidanceByTrack) return undefined
  const entries = tracks.flatMap(({ id }) => {
    const guide = field.guidanceByTrack?.[id]
    if (!guide) return []
    const cleaned: TrackFieldGuidance = {
      labelSuffix: field.type === 'richText' ? guide.labelSuffix?.trim() || undefined : undefined,
      labelSuffixZh: field.type === 'richText' ? guide.labelSuffixZh?.trim() || undefined : undefined,
      help: guide.help?.trim() || undefined,
      helpZh: guide.helpZh?.trim() || undefined,
    }
    return Object.values(cleaned).some(Boolean) ? [[id, cleaned] as const] : []
  })
  return entries.length ? Object.fromEntries(entries) : undefined
}

export interface LegacyRubricGroup {
  criteria: ScoreCriterion[]
  sources: { kind: EntryKind; track: AwardDefinition['tracks'][number] }[]
}

/** Preserve the order of score inputs when comparing rubrics from older event configurations. */
export function legacyRubricGroups(definition: Pick<AwardDefinition, 'nominationType' | 'tracks' | 'criteriaByType'>): LegacyRubricGroup[] {
  if (!Object.keys(definition.criteriaByType ?? {}).length) return []
  const groups = new Map<string, LegacyRubricGroup>()
  for (const kind of entryKinds(definition.nominationType)) {
    for (const track of definition.tracks) {
      const criteria = definition.criteriaByType?.[kind]?.[track.id] ?? []
      const key = JSON.stringify(criteria.map(({ label, weight, labelZh, description }) =>
        [label, weight, labelZh ?? '', description?.en ?? '', description?.zh ?? '']))
      const group = groups.get(key)
      if (group) group.sources.push({ kind, track })
      else groups.set(key, { criteria, sources: [{ kind, track }] })
    }
  }
  return Array.from(groups.values())
}

export function blankRules(): RegistrationRules {
  return { nominationType: 'team', poolMode: 'separate', tracks: [], forms: {}, scoringEnabled: false, criteria: [] }
}

/** Only enabled types and currently registered tracks belong in a saved configuration. */
export function prepareRules(input: RegistrationRules, locale: Locale, previousTracks: RegistrationRules['tracks'] = []): RegistrationRules {
  const zh = locale === 'zh'
  const error = (section: string, en: string, cn: string): never => { throw new RegistrationIssue(section, zh ? cn : en) }
  const tracks = input.tracks.map(track => {
    const en = track.description?.en?.trim() ?? ''
    const cn = track.description?.zh?.trim() || undefined
    return { ...track, name: { en: track.name.en.trim(), zh: track.name.zh?.trim() || undefined },
      description: en || cn ? { en, zh: cn } : undefined }
  })
  if (!tracks.length) error('tracks', 'Add at least one award track.', '请至少添加一条赛道。')
  const names = tracks.map(track => track.name.en.toLowerCase())
  if (names.includes('')) error('tracks', 'Enter an English name for every track.', '请为每条赛道填写英文名称。')
  const duplicate = tracks.find((track, i) => names.indexOf(track.name.en.toLowerCase()) < i)
  if (duplicate) error('tracks', 'Duplicate track name: ' + duplicate.name.en, '赛道名称重复：' + duplicate.name.en)
  const previousWithoutDescription = previousTracks.filter(track => !track.description?.en?.trim() && !track.description?.zh?.trim())
  const missing = tracks.find(track => !track.description && !previousWithoutDescription.some(previous => previous.id === track.id))
  if (missing) error('tracks', 'Enter an English or Chinese description for ' + missing.name.en + '.',
    '请为「' + (missing.name.zh || missing.name.en) + '」填写中文或英文赛道简介。')

  const criteria = (input.scoringEnabled === false ? [] : input.criteria ?? []).map(({ label, weight, labelZh, description }) => {
    const name = label.trim()
    if (labelZh == null && description == null) return { label: name, weight }
    const chinese = labelZh?.trim()
    const en = description?.en.trim()
    const zh = description?.zh?.trim()
    if (!chinese || !en || !zh) return error('scoring', 'Enter the criterion name and explanation in English and Chinese.',
      '请填写指标的中英文名称与解释。')
    return { label: name, weight, labelZh: chinese, description: { en, zh } }
  })
  if (criteria.length && (criteria.some(row => !row.label || !Number.isInteger(row.weight) || row.weight < 1 || row.weight > 100) ||
      criteria.reduce((total, row) => total + row.weight, 0) !== 100)) {
    error('scoring', 'Name every criterion and set weights totalling 100%.', '请填写评分指标名称，权重合计须为 100%。')
  }
  const forms: RegistrationRules['forms'] = {}
  const votingByType: RegistrationRules['votingByType'] = {}
  for (const kind of entryKinds(input.nominationType)) {
    const fields = input.forms[kind] ?? []
    for (const field of fields) {
      if (!field.label.trim() || (field.type === 'select' && (!field.options?.length || field.options.some(option => !option.trim())))) {
        error('forms', kindLabel(kind, 'en') + ': label each field and supply choices for selection fields.', kindLabel(kind, 'zh') + '表单：请填写字段名称，并为下拉字段添加选项。')
      }
      const limit = field.maxCharacters
      const ceiling = nominationCharacterCeiling(field)
      if (limit != null && ((field.type !== 'text' && field.type !== 'richText') || !Number.isInteger(limit) || limit < 1 || limit > ceiling)) {
        error('forms', field.label + ': enter a text character limit from 1 to ' + ceiling + '.',
          field.label + '：请输入 1 至 ' + ceiling + ' 之间的字符上限。')
      }
    }
    if (fields.length) forms[kind] = fields.map(field => ({ ...field, label: field.label.trim(), options: field.options?.map(option => option.trim()),
      help: field.help?.trim() || undefined, helpZh: field.helpZh?.trim(), guidanceByTrack: prepareTrackGuidance(field, tracks) }))
    const quota = input.votingByType?.[kind]
    if (quota) votingByType[kind] = quota
  }
  if (input.voting?.sameDepartmentLimit != null && input.voting.sameDepartmentLimit > input.voting.votesPerPool) {
    error('voting', 'The department quota cannot exceed the pool quota.', '本部门票额不能大于每组票额。')
  }
  return { tracks, forms, nominationType: input.nominationType, poolMode: input.nominationType === 'both' ? input.poolMode : 'separate',
    allowMultipleNominations: input.allowMultipleNominations === true, voting: input.voting, votingByType, scoringEnabled: input.scoringEnabled, criteria }
}

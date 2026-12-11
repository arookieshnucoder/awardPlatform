import type { CSSProperties } from 'react'
import { nominationClosesAt, nominationResubmissionClosesAt } from '../../config/nominationWindow'
import { votingEndsAt, votingStartsAt } from '../../config/votingWindow'
import type { AwardEvent, Locale, Localized, Stage } from '../../services/awardDirectoryService'

export const directoryPath = '/award-events'
export const legacyPath = '/DigitalPioneerAward'
export const managerApproval = { en: 'Manager Approval', zh: '经理审批' }
export const teamMemberPrompt = {
  en: 'Type @ to search for employees. Separate multiple members with ";", or enter names and departments directly.',
  zh: '输入 @ 搜索员工，多位成员用 “;” 分隔，或直接输入姓名和部门。',
}
export const memberSearchPrompt = {
  en: 'Type @ to search for employees by Chinese or English name.',
  zh: '输入 @ 搜索员工，可使用中文或英文姓名。',
}
export const stages: Record<Stage, Localized> = {
  nomination: { en: 'Nomination', zh: '提名' },
  resubmission: { en: 'Resubmission', zh: '重提' },
  approval: { en: 'HoD approval', zh: 'HoD 审批' },
  voting: { en: 'Voting', zh: '投票' },
  scoring: { en: 'Scoring', zh: '评分' },
}
const stageIds = Object.keys(stages) as Stage[]

export function text(value: Localized | null | undefined, locale: Locale) {
  return value?.[locale] || value?.en || ''
}

export const overviewPath = (event: AwardEvent) => `${directoryPath}/e/${event.slug}`
export const eventPath = (event: AwardEvent) => event.entryType === 'legacy' ? legacyPath : overviewPath(event)
export const editPath = (event: AwardEvent) => `${directoryPath}/manage?edit=${event.slug}`
export const backdrop = (url?: string | null) => url ? { '--image': `url("${url}")` } as CSSProperties : undefined

export function theme(event: AwardEvent) {
  if (event.entryType === 'legacy') return 'theme-bd'
  return event.slug === 'rbcn-excellent-team-2026' ? 'theme-rbcn' : 'theme-local'
}

export type Milestone = { at: number; label: Localized }

export function unscheduledStages(event: AwardEvent, visibleStages: readonly Stage[]): Localized[] {
  if (event.entryType === 'legacy') return []
  return visibleStages.filter(stage => (stage !== 'scoring' || event.definition.scoringEnabled !== false)
    && !event.definition.windows[stage]).map(stage => stages[stage])
}

export function milestones(event: AwardEvent, visibleStages: readonly Stage[] = stageIds): Milestone[] {
  if (event.entryType === 'legacy') {
    return [
      { at: nominationClosesAt, label: { en: 'New nomination entry closes', zh: '新提名入口关闭' } },
      { at: nominationResubmissionClosesAt, label: { en: 'Resubmissions close', zh: '退回重提结束' } },
      { at: votingStartsAt, label: { en: 'Public voting opens', zh: '大众投票开放' } },
      { at: votingEndsAt, label: { en: 'Public voting closes', zh: '大众投票结束' } },
    ]
  }
  return visibleStages.flatMap((stage) => {
    if (stage === 'scoring' && event.definition.scoringEnabled === false) return []
    const window = event.definition.windows[stage]
    return window ? [
      { at: Date.parse(window.opensAt), label: { en: `${stages[stage].en} opens`, zh: `${stages[stage].zh}开始` } },
      { at: Date.parse(window.closesAt), label: { en: `${stages[stage].en} closes`, zh: `${stages[stage].zh}截止` } },
    ] : []
  }).sort((a, b) => a.at - b.at)
}

export function statusOf(event: AwardEvent, now: number) {
  if (!event.published) return 'draft'
  if (event.entryType === 'legacy') return now >= votingEndsAt ? 'closed' : 'open'
  const dates = milestones(event)
  if (!dates.length) return 'upcoming'
  if (now < dates[0].at) return 'upcoming'
  return now < dates[dates.length - 1].at ? 'open' : 'closed'
}

export function formatDate(at: number, locale: Locale, options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }, timeZone = 'Asia/Shanghai') {
  return new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-GB', { ...options, timeZone }).format(at)
}

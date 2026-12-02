import { useEffect, useRef, useState } from 'react'
import { notifyEntryClosed } from '../../lib/entryNotice'
import type { AwardEvent, AwardField, EntryKind, Locale, Stage } from '../../services/awardDirectoryService'
import type { WorkflowAccess } from '../../services/configuredAwardWorkflow'
import { formatDate, text } from './awardPresentation'
import { kindLabel } from './registrationRules'

export interface WorkflowProps { event: AwardEvent; userId: string; locale: Locale }
export function nominationTitleField(fields: AwardField[]) {
  return fields.find(field => ['project_name', 'team_name'].includes(field.key) && field.type === 'text')
}

const sectionNames: Record<Stage, string> = {
  nomination: 'Nomination', resubmission: 'Resubmission', approval: 'HoD Approval', voting: 'Voting', scoring: 'Committee Scoring',
}
export function sectionStage(section: string): Stage | undefined {
  switch (section) {
    case 'nominate': return 'nomination'
    case 'approvals': return 'approval'
    case 'browse': return 'voting'
    case 'scoring': return 'scoring'
  }
}

export function canOpenWorkflow(access: WorkflowAccess | undefined, section: string): boolean {
  if (!access) return false
  switch (section) {
    case 'mine': return true
    case 'nominate': return access.canNominate
    case 'approvals': return access.canApprove
    case 'browse':
    case 'records':
    case 'votes': return access.canVote
    case 'scoring': return access.canScore
    case 'results': return access.canManage || (access.canViewResults ?? access.canScore)
    case 'people':
    case 'manage-nominations': return access.canManage
    default: return false
  }
}

export function stageNotice(event: AwardEvent, stage: Stage | undefined, now = Date.now()): string | null {
  if (!stage || (event.published && event.canManage)) return null
  const range = event.definition.windows[stage]
  const name = sectionNames[stage]
  if (!event.published || !range || now < Date.parse(range.opensAt)) return name + ' is coming soon.'
  const end = Date.parse(range.closesAt)
  if (now < end) return null
  const zone = event.definition.timezone
  const timeStyle = end % 60000 === 0 ? 'short' : 'medium'
  return name + ' Section is closed at ' + formatDate(end, 'en', { dateStyle: 'medium', timeStyle }, zone) + ' (' + zone + ').'
}

export function useStageWindow(event: AwardEvent, stage: Stage | undefined) {
  const range = stage && event.definition.windows[stage]
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const start = Date.parse(range?.opensAt ?? '')
    const end = Date.parse(range?.closesAt ?? '')
    const next = [start, end].filter(t => t > now).sort((a, b) => a - b)[0]
    if (next == null) return
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, Math.min(next - Date.now(), 2_147_483_647)))
    return () => window.clearTimeout(timer)
  }, [now, range?.opensAt, range?.closesAt])
  const reason = stageNotice(event, stage, now)
  return { open: !reason, reason: reason ?? '' }
}

/** Announce each transition once, including when React replays mount effects. */
export function useStageNotice(reason?: string | null) {
  const previous = useRef<string | null | undefined>(null)
  useEffect(() => {
    if (reason && reason !== previous.current) notifyEntryClosed(reason)
    previous.current = reason
  }, [reason])
}

export function typeTrack(event: AwardEvent, kind: EntryKind, trackId: string, locale: Locale) {
  return kindLabel(kind, locale) + ' · ' + (text(event.definition.tracks.find(t => t.id === trackId)?.name, locale) || trackId)
}

import { getDigitalPioneerTracks, normalizeDigitalPioneerTrack } from '../config/digitalPioneer'
import type { Idea } from '../services/ideaService'
import type { JudgeScore, ScoreSummary } from '../services/judgingService'
import type { VotingCriteria } from '../services/votingService'
import { IdeaService } from '../services/ideaService'
import { getAllPages } from '../services/pagination'
import { isTeamNomination } from '../lib/nominationStatus'
import type { NominationFilterValues } from '../components/DigitalPioneer/NominationFilters'

export function nominationDepartment(idea: Idea): string {
  return idea.projectAttachments?.find((attachment) => attachment.type === 'nomination')?.nomineeOrgCode?.split('-')[0] ?? ''
}

export function matchesNominationFilters(idea: Idea, filters: NominationFilterValues): boolean {
  if (filters.category && filters.category !== idea.category) return false
  if (filters.department && filters.department !== nominationDepartment(idea)) return false
  const name = idea.projectAttachments?.find((attachment) => attachment.type === 'nomination')?.name
  const search = filters.search.toLowerCase()
  return [idea.title, idea.description, name, nominationDepartment(idea)].some((value) => value?.toLowerCase().includes(search))
}

export function officialCriteria(criteria: VotingCriteria[]): boolean {
  return criteria.length === 3 && [1, 2, 3].every((slot) => criteria.some((item) => item.name === `DPA track criterion ${slot}`))
}

export async function loadAllNominations(hackathonId: string) {
  return getAllPages((page) => IdeaService.getIdeas(hackathonId, page, 100))
}

export function rankCommitteeScores(scores: ScoreSummary[], includeVotes = false) {
  const sorted = scores.map((score) => ({ ...score, panelScore: score.judgeCount === 0 ? null : score.panelScore }))
  // Compare integer hundredths, matching the API's two-decimal committee score.
  const rankValue = (score: ScoreSummary) => includeVotes
    ? score.voteCount * 100 + Math.round((score.panelScore ?? 0) * 100)
    : score.panelScore
  sorted.sort((a, b) => (rankValue(b) ?? -1) - (rankValue(a) ?? -1)
    || a.ideaTitle.localeCompare(b.ideaTitle))
  let rank = 0
  return sorted.map((score, index) => {
    const value = rankValue(score)
    if (index === 0 || value !== rankValue(sorted[index - 1])) rank = index + 1
    return { ...score, displayRank: value === null ? null : rank }
  })
}

export function savedEvaluation(scores: JudgeScore[]) {
  const note = scores.find((score) => score.comment)?.comment ?? ''
  const recommendation = /^Recommendation: ([^\n]+)/.exec(note)?.[1] ?? null
  return {
    scores: Object.fromEntries(scores.filter((score) => score.criterionId).map((score) => [score.criterionId!, score.score])),
    recommendation,
    comment: note.replace(/^Recommendation: [^\n]+\n*/, ''),
  }
}

export function criteriaForNomination(criteria: VotingCriteria[], idea: Idea): VotingCriteria[] {
  const type = isTeamNomination(idea) ? 'team' : 'individual'
  const track = getDigitalPioneerTracks(type).find((item) => item.value === normalizeDigitalPioneerTrack(idea.category, idea.tags ?? []))
  if (!track || !officialCriteria(criteria)) return criteria
  return [...criteria].sort((a, b) => a.name.localeCompare(b.name)).map((criterion, index) => {
    const standard = track.standards[index]
    const weight = Number(/\((\d+)%\)/.exec(standard.title ?? '')?.[1])
    return { ...criterion, name: (standard.title ?? criterion.name).replace(/ \(\d+%\)$/, ''), description: standard.text, weight }
  })
}

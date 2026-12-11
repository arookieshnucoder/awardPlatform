import { api } from '../lib/apiClient'
import type { NominationAnswer } from '../lib/nominationFormatting'
import type { EntryKind, ScoreCriterion } from './awardDirectoryService'

export interface WorkflowAccess {
  canNominate: boolean; canApprove: boolean; canVote: boolean; canScore: boolean; canManage: boolean
  canViewResults?: boolean
  nomineeDisplayName?: string | null
}
export interface EventMember { profileId: string; name: string; department?: string; selectionLabel?: string }
export type Answers = Record<string, string | string[]>
export type NominationFormats = Record<string, NominationAnswer>
export interface DraftMemberInput { text: string; labels: Record<string, string> }
export interface NominationDraftPayload {
  title: string; trackId: string; answers: Answers; formats: NominationFormats
  memberNames: Record<string, string>; fileNames: Record<string, string>
  memberInputs?: Record<string, DraftMemberInput>
}
export type NominationStatus = 'pending' | 'approved' | 'rejected'
export interface NominationInput { nominationType: EntryKind; trackId: string; title: string; answers: Answers; formats?: NominationFormats; submissionId?: string }
export interface EventNomination extends NominationInput {
  id: string; submitterId: string; submitterName: string; department: string; hodId: string | null;
  status: NominationStatus; revision: number; createdAt: string; updatedAt: string;
  canDecide?: boolean;
  fileNames?: Record<string, string>; memberNames?: Record<string, string>;
  history: { revision: number; status: NominationStatus; actorId: string; comment?: string; at: string }[]
}
export interface SubmissionSlot { nominationType: EntryKind; deleted: boolean }
export type BatchDecision = { items: Pick<EventNomination, 'id' | 'revision'>[]; decision: 'approved' | 'rejected'; comment?: string }
export interface ManagedNomination {
  id: string; title: string; nominationType: EntryKind; trackId: string; submitterName: string;
  status: NominationStatus; deleted: boolean; deleteBy: string | null
}
export interface Candidate { id: string; title: string; nominationType: EntryKind; trackId: string; department: string; voted: boolean; voteCount?: number }
export interface Evaluation { candidate: Candidate; criteria: ScoreCriterion[]; scores: number[] | null; comment: string | null; weightedTotal: number | null }
export interface Ranking extends Omit<Candidate, 'voted'> { scoreCount: number; averageScore: number | null; rank: number | null; voteCount: number }
export interface RankingDetails {
  criteria: ScoreCriterion[]
  evaluations: { scorerId: string; scorerName: string; scores: number[]; weightedTotal: number; comment: string }[]
}

const base = (slug: string) => '/api/v1/award-events/' + encodeURIComponent(slug)
const nomination = (slug: string, id: string) => base(slug) + '/nominations/' + encodeURIComponent(id)
type DraftSource = { id: string; revision: number }
function draftEndpoint(slug: string, nominationType: EntryKind, trackId: string | undefined, source?: DraftSource) {
  const params = new URLSearchParams({ nominationType })
  if (source) {
    params.set('nominationId', source.id)
    params.set('revision', String(source.revision))
  } else if (trackId) params.set('trackId', trackId)
  return base(slug) + '/nominations/draft?' + params.toString()
}
export const workflowKey = (userId: string, slug: string) => ['award-workflow', userId, slug] as const

export const awardWorkflow = {
  access: (slug: string) => api.get<WorkflowAccess>(base(slug) + '/workflow/access'),
  members: (slug: string, q: string, signal?: AbortSignal) => api.get<EventMember[]>(base(slug) + '/workflow/members?q=' + encodeURIComponent(q), { signal }),
  draft: (slug: string, type: EntryKind, trackId: string | undefined, source?: DraftSource, signal?: AbortSignal) =>
    api.get<{ payload: NominationDraftPayload | null }>(draftEndpoint(slug, type, trackId, source), { signal }),
  saveDraft: (slug: string, type: EntryKind, eventVersion: number, payload: NominationDraftPayload, source?: DraftSource) =>
    api.put<{ payload: NominationDraftPayload }>(draftEndpoint(slug, type, payload.trackId, source), { eventVersion, payload }),
  submit: (slug: string, data: NominationInput) => api.post<EventNomination>(base(slug) + '/nominations', data),
  resubmit: (slug: string, id: string, revision: number, data: NominationInput) =>
    api.put<EventNomination>(nomination(slug, id) + '/resubmit', { ...data, revision }),
  mine: (slug: string) => api.get<EventNomination[]>(base(slug) + '/nominations/mine'),
  submissionSlots: (slug: string) => api.get<SubmissionSlot[]>(base(slug) + '/nominations/submission-slots'),
  manageNominations: (slug: string) => api.get<ManagedNomination[]>(base(slug) + '/nominations/manage'),
  deleteNomination: (slug: string, id: string) => api.delete(nomination(slug, id)),
  approvals: (slug: string) => api.get<EventNomination[]>(base(slug) + '/approvals'),
  decideBatch: (slug: string, input: BatchDecision) =>
    api.post<{ processed: number }>(base(slug) + '/approvals/batch', input),
  exportApprovals: (slug: string) => api.download(base(slug) + '/approvals/export'),
  detail: (slug: string, id: string) => api.get<EventNomination>(nomination(slug, id)),
  forResubmission: (slug: string, id: string) => api.get<EventNomination>(nomination(slug, id) + '/resubmit'),
  decide: (slug: string, id: string, revision: number, decision: 'approved' | 'rejected', comment: string) =>
    api.post(nomination(slug, id) + '/decision', { revision, decision, comment }),
  file: (slug: string, nominationType: EntryKind, key: string, selected: File, id?: string) => {
    const body = new FormData()
    body.append('nominationType', nominationType)
    body.append('fieldKey', key)
    body.append('file', selected)
    if (id) body.append('nominationId', id)
    return api.post<{ id: string; name: string }>(base(slug) + '/nomination-files', body)
  },
  fileUrl: (slug: string, fileId: string) => api.get<{ url: string }>(base(slug) + '/nomination-files/' + encodeURIComponent(fileId) + '/url'),
  candidates: (slug: string) => api.get<Candidate[]>(base(slug) + '/candidates'),
  myVotes: (slug: string) => api.get<Candidate[]>(base(slug) + '/votes/mine'),
  vote: (slug: string, id: string, withdraw: boolean) => {
    const url = base(slug) + '/votes/' + encodeURIComponent(id)
    return withdraw ? api.delete(url) : api.put(url)
  },
  evaluations: (slug: string) => api.get<Evaluation[]>(base(slug) + '/evaluations'),
  evaluate: (slug: string, id: string, scores: number[], comment: string) =>
    api.put(base(slug) + '/evaluations/' + encodeURIComponent(id), { scores, comment }),
  results: (slug: string) => api.get<Ranking[]>(base(slug) + '/results'),
  exportVotes: (slug: string) => api.download(base(slug) + '/results/export'),
  resultDetails: (slug: string, id: string) => api.get<RankingDetails>(base(slug) + '/results/' + encodeURIComponent(id)),
}

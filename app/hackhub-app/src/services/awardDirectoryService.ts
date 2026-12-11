import { api } from '../lib/apiClient'

export type Locale = 'en' | 'zh'
export type Localized = { en: string; zh?: string }
export type NominationType = 'team' | 'individual' | 'both'
export type Stage = 'nomination' | 'resubmission' | 'approval' | 'voting' | 'scoring'
export type AwardView = 'all' | 'following' | 'organized'
export type AwardStatus = 'all' | 'open' | 'upcoming' | 'closed' | 'draft'
export type AssetPurpose = 'cover' | 'background' | 'prize'
export type EntryKind = Exclude<NominationType, 'both'>
export type VoteQuota = { scope: 'track' | 'event'; limit: number; allowWithdrawal: boolean }
export type ScoreCriterion = { label: string; weight: number; labelZh?: string | null; description?: Localized | null }
export type TrackFieldGuidance = { labelSuffix?: string; labelSuffixZh?: string; help?: string; helpZh?: string }
export type AwardField = {
  key: string
  label: string
  type: 'text' | 'richText' | 'members' | 'select' | 'image' | 'attachment'
  required: boolean
  ownerOnly?: boolean
  maxWords?: number
  maxCharacters?: number
  options?: string[]
  help?: string
  helpZh?: string
  maxFileMiB?: number
  allowArchives?: boolean
  useTrackDescription?: boolean
  guidanceByTrack?: Record<string, TrackFieldGuidance>
}

export type AwardDefinition = {
  title: Localized
  organizer: string
  summary?: Localized | null
  description?: Localized | null
  rules?: Localized | null
  prizes?: Localized | null
  prizeImageIds?: string[]
  contacts?: { coordinatorEmail?: string | null; departmentEmail?: string | null } | null
  nominationType: NominationType
  allowMultipleNominations?: boolean
  separateVotingRoster?: boolean
  tracks: { id: string; name: Localized; description?: Localized }[]
  timezone: string
  windows: Partial<Record<Stage, { opensAt: string; closesAt: string }>>
  poolMode: 'separate' | 'combined'
  forms: Partial<Record<Exclude<NominationType, 'both'>, AwardField[]>>
  voting?: { votesPerPool: number; allowWithdrawal: boolean; sameDepartmentLimit?: number } | null
  showVoteTotals?: boolean
  scoringEnabled?: boolean | null
  criteria?: ScoreCriterion[]
  votingByType?: Partial<Record<EntryKind, VoteQuota>>
  criteriaByType?: Partial<Record<EntryKind, Record<string, ScoreCriterion[]>>>
  coverImageId?: string | null
  backgroundImageId?: string | null
}

export type AwardEvent = {
  id: string
  slug: string
  entryType: 'legacy' | 'configured'
  featuredOrder: number | null
  version: number
  published: boolean
  followed: boolean
  canManage: boolean
  owner?: boolean
  definition: AwardDefinition
  coverUrl?: string | null
  backgroundUrl?: string | null
  prizeImageUrls?: string[]
}

export type AwardPage = { content: AwardEvent[]; page: number; pageSize: number; total: number }
export type AwardHighlights = { featured: AwardEvent[]; upcoming: AwardEvent[] }

const endpoint = '/api/v1/award-events'
const eventEndpoint = (slug: string) => `${endpoint}/${encodeURIComponent(slug)}`

function draftRequest(request: { definition: AwardDefinition } & ({ slug: string } | { version: number }), roster?: File, votingRoster?: File) {
  if (!roster && !votingRoster) return request
  const body = new FormData()
  body.append('request', new Blob([JSON.stringify(request)], { type: 'application/json' }))
  if (roster) body.append('roster', roster)
  if (votingRoster) body.append('votingRoster', votingRoster)
  return body
}

export const awardDirectory = {
  list: (view: AwardView, page: number, status: AwardStatus, search: string) => {
    const params = new URLSearchParams({ view, page: String(page), status, q: search })
    return api.get<AwardPage>(`${endpoint}?${params}`)
  },
  highlights: () => api.get<AwardHighlights>(`${endpoint}?highlights`),
  creationAccess: () => api.get<{ canCreate: boolean }>(`${endpoint}/creation/access`),
  get: (slug: string) => api.get<AwardEvent>(eventEndpoint(slug)),
  create: (slug: string, definition: AwardDefinition, roster?: File, votingRoster?: File) =>
    api.post<AwardEvent>(endpoint, draftRequest({ slug, definition }, roster, votingRoster)),
  save: (slug: string, version: number, definition: AwardDefinition, roster?: File, votingRoster?: File) =>
    api.put<AwardEvent>(`${eventEndpoint(slug)}/config/draft`, draftRequest({ version, definition }, roster, votingRoster)),
  publish: (event: AwardEvent) => api.post<AwardEvent>(`${eventEndpoint(event.slug)}/publish`, { version: event.version }),
  deleteDraft: (event: AwardEvent) => api.delete(`${eventEndpoint(event.slug)}/config/draft?version=${event.version}`),
  follow: (event: AwardEvent) => event.followed
    ? api.delete(`${eventEndpoint(event.slug)}/follow`)
    : api.put(`${eventEndpoint(event.slug)}/follow`),
  image: (slug: string, purpose: AssetPurpose, file: File) => {
    const body = new FormData()
    body.append('purpose', purpose)
    body.append('file', file)
    return api.post<{ id: string }>(`${eventEndpoint(slug)}/images`, body)
  },
}

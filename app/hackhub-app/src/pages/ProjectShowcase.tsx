import {
  Container,
  Stack,
  Title,
  Text,
  Card,
  Group,
  Badge,
  Button,
  Grid,
  ActionIcon,
  Avatar,
  ThemeIcon,
  Select,
  NativeSelect,
  TextInput,
  SimpleGrid,
  Modal,
  Center,
  Alert,
  Image,
  FileInput,
  Input,
  List,
  UnstyledButton,
  Checkbox,
  Slider,
} from '@mantine/core'
import {
  IconTrophy,
  IconThumbUp,
  IconThumbUpFilled,
  IconBrandGithub,
  IconWorldWww,
  IconUser,
  IconExternalLink,
  IconUpload,
  IconGavel,
  IconArrowRight,
  IconInfoCircle,
  IconPhoto,
  IconCheck,
  IconTrash,
} from '@tabler/icons-react'
import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuthStore } from '../store/authStore'
import { useLanguage } from '../contexts/LanguageContext'
import { notifications } from '@mantine/notifications'
import { getAllPages } from '../services/pagination'
import { ApiError } from '../lib/apiClient'
import { votingLimitText } from '../lib/awardVotingRules'
import { HackathonService } from '../services/hackathonService'
import { PublicAwardService, type AwardSummary } from '../services/publicAwardService'
import { IdeaService, type Idea, type CreateIdeaInput, type ProjectAttachment } from '../services/ideaService'
import { useRealtime } from '../hooks/useRealtime'
import { useNominationEligibility } from '../hooks/useNominationEligibility'
import { NominationProgress } from '../components/DigitalPioneer/NominationProgress'
import { NominationAnswerBody, NominationAnswerDetails, NominationAnswerEditor } from '../components/DigitalPioneer/NominationAnswer'
import { NominationReview } from '../components/DigitalPioneer/NominationReview'
import { isNomineeDepartmentWarning, isTeamNomination, nominationGatewayError, nominationState, occupiesNominationSlot } from '../lib/nominationStatus'
import { answerText, formattedAnswers, individualAnswerHeadings as nominationHeadings, type AnswerFormats, type FormattedAnswers } from '../lib/nominationFormatting'
import { validateNominationPdf } from '../services/storageService'
import { NominationFilters, NominationTypeSwitch, type NominationFilterValues } from '../components/DigitalPioneer/NominationFilters'
import { parseNominationDescription } from '../lib/nominationDescription'
import { NominationEvidence } from '../components/DigitalPioneer/NominationEvidence'
import { LocalNominationAttachment } from '../components/DigitalPioneer/LocalNominationAttachment'
import { NominationDraftStore, nominationDraftKey, type NominationDraft } from '../services/nominationDraftStore'
import { TeamNominationForm, type TeamNominationDraft } from '../components/DigitalPioneer/TeamNominationForm'
import { useNominationType } from '../hooks/useNominationType'
import { useNominationResubmissionClosed } from '../hooks/useNominationResubmissionClosed'
import { nominationResubmissionClosedMessage } from '../config/nominationWindow'
import { ProfileService } from '../services/profileService'
import { StorageService, MAX_UPLOAD_BYTES, PHOTO_ACCEPT, validatePersonalPhoto } from '../services/storageService'
import { TeamService } from '../services/teamService'
import { JudgingService } from '../services/judgingService'
import {
  DIGITAL_PIONEER_TRACKS,
  getDigitalPioneerTracks,
  normalizeDigitalPioneerTrack,
} from '../config/digitalPioneer'
import { AwardCriteriaList } from '../components/AwardCriteriaList'
import { VoteCart, VoteCartItem } from '../components/VoteCart'
import './DigitalPioneer.css'

const BD_VOTING_MESSAGE = 'Only folks from the BD department can vote.'
const BD_NOMINATION_MESSAGE = 'Only associates from the BD China can submit'
const BD_NOMINATION_DELETION_ENABLED = false

function votingAward<T extends AwardSummary>(awards: T[], requestedId: string | null) {
  return awards.find(award => requestedId === null ? award.votingRules?.digitalPioneer : award.id === requestedId)
}

function awardsToLoad<T extends AwardSummary>(awards: T[], votingPage: boolean, requestedId: string | null): T[] {
  if (!votingPage) return awards
  const selected = votingAward(awards, requestedId)
  return selected?.votingRules ? [selected] : []
}

function nomineeNameFromEmail(email?: string): string | undefined {
  const localPart = email?.split('@', 2)[0].replace(/^fixed-term\./i, '')
  const parts = localPart?.replace(/\d/g, '').split('.').filter(Boolean)
  return parts && parts.length >= 2 ? parts.join(' ') : undefined
}

function otherCoreTeamMembers(value: string, ...nominatorNames: string[]): string[] {
  const nameKey = (name: string) => name.replace(/^[^(]*\//, '').trim()
    .replace(/^(?:mr|mrs|ms|dr)\.?\s+/i, '').toLowerCase().split(/\s+/).sort().join(' ')
  const seen = new Set(nominatorNames.map(nameKey))
  const members: string[] = []
  for (const entry of value.split(/[;；\r\n]+/)) {
    const name = entry.trim()
    const key = nameKey(name)
    if (!key || seen.has(key)) continue
    seen.add(key)
    members.push(name)
  }
  return members
}

interface Project {
  id: string
  createdBy?: string
  title: string
  description: string
  nominee_name: string
  nominee_org_code: string
  coreTeamMembers?: string[]
  hackathon_id: string
  category: string
  technologies: string[]
  github_url?: string
  demo_url?: string
  video_url?: string
  images: string[]
  photos?: ProjectAttachment[]
  votes: number
  user_vote?: boolean
  nomination_type: 'individual' | 'team'
  documents?: ProjectAttachment[]
  formattedAnswers?: FormattedAnswers
  approvalStatus?: Idea['approvalStatus']
  status: 'draft' | 'submitted' | 'in-progress' | 'completed'
  created_at: string
  submission_date: string
}
const nominationStateZh = { approved: '审核通过', pending: '审核中', rejected: '审核未通过' }

function NominationTrackBadge({ project, language }: { project: Project; language: 'en' | 'zh' }) {
  const category = normalizeDigitalPioneerTrack(project.category, project.technologies)
  const track = DIGITAL_PIONEER_TRACKS.find((item) => item.value === category)
  return (
    <div className="dp-candidate-track">
      <Badge variant="light" translate="no">{(language === 'zh' ? track?.labelZh : track?.label) ?? category}</Badge>
    </div>
  )
}

interface ProjectUploadForm {
  hackathonId: string
  executiveSummary: string
  achievementImpact: string
  cultureDemonstration: string
  formats?: AnswerFormats
  category: string
  technologies: string
}

interface IndividualNominationDraft {
  form: ProjectUploadForm
  photo: File | null
  document: File | null
  approvalVersion?: number
}

type TrackDraft = NominationDraft<IndividualNominationDraft | TeamNominationDraft>

const emptyUploadForm = (): ProjectUploadForm => ({
  hackathonId: '',
  executiveSummary: '',
  achievementImpact: '',
  cultureDemonstration: '',
  category: '',
  technologies: '',
})

const parseNominationTags = (value: string, separators = /[,，、;；]/): string[] =>
  [...new Set(value.split(separators).map((tag) => tag.trim()).filter(Boolean))]

const tagHint = 'Add up to 5 tags. Use 、 , ， ; or ； to separate them.'

const individualAnswerFields = ['executiveSummary', 'achievementImpact', 'cultureDemonstration'] as const

function nominationSummary(description: string) {
  const sections = parseNominationDescription(description)
  return sections.find((section) => section.heading === nominationHeadings[0])?.body
    ?? sections.find((section) => !section.heading)?.body ?? ''
}

function useShowcasePhoto(project: Project | null, enabled: boolean, attempt = 0) {
  const photos = project?.photos
  const fallback = project?.images[0]
  const [resolved, setResolved] = useState<{ photos: ProjectAttachment[]; attempt: number; src: string }>()
  useEffect(() => {
    if (!enabled || !photos?.length) return
    let active = true
    async function resolve(sources: ProjectAttachment[]) {
      for (const photo of sources) {
        if (!active) return
        const url = photo.storageKey
          ? await StorageService.getPresignedUrl('project-attachments', photo.storageKey).catch(() => photo.url)
          : photo.url
        if (url) {
          if (active) setResolved({ photos: sources, attempt, src: url })
          return
        }
      }
      if (active) setResolved({ photos: sources, attempt, src: fallback ?? '' })
    }
    void resolve(photos)
    return () => { active = false }
  }, [photos, fallback, enabled, attempt])
  if (!photos?.length) return fallback
  return resolved?.photos === photos && resolved.attempt === attempt ? resolved.src : undefined
}

function NomineeAvatar({ project, size }: { project: Project; size: number }) {
  const photo = useShowcasePhoto(project, true)
  return <Avatar src={photo || undefined} alt={project.nominee_name} size={size} radius="md"><IconUser /></Avatar>
}

function NomineePhoto({ project }: { project: Project }) {
  const container = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading')
  const [attempt, setAttempt] = useState(0)
  const src = useShowcasePhoto(project, visible, attempt)
  const failed = status === 'error' || src === ''
  const name = project.nominee_name

  useEffect(() => {
    if (!container.current) return
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    // Limit preloading to the next row instead of downloading every original photo.
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisible(true)
        observer.disconnect()
      }
    }, { rootMargin: '300px' })
    observer.observe(container.current)
    return () => observer.disconnect()
  }, [])

  return (
    <div ref={container} className="dp-candidate-photo" style={{ position: 'relative' }}>
      {visible && src && <Image key={attempt} src={src} alt={`${name} nomination`} fit="contain"
        decoding="async" w="100%" h="100%"
        onLoad={() => setStatus('loaded')} onError={() => setStatus('error')}
        style={{ visibility: status === 'loaded' ? 'visible' : 'hidden' }} />}
      {status !== 'loaded' && <Stack gap="xs" align="center" justify="center"
        style={{ position: 'absolute', inset: 0 }}>
        <IconUser size={24} aria-hidden="true" />
        <Text size="sm" role="status">{failed ? 'Photo unavailable' : 'Loading photo…'}</Text>
        {failed && <Button size="compact-xs" variant="subtle" onClick={() => {
          setStatus('loading')
          setAttempt((current) => current + 1)
        }}>Retry photo</Button>}
      </Stack>}
    </div>
  )
}

function usePhotoUrl(file: File | null) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!file) {
      setUrl(null)
      return
    }
    const objectUrl = URL.createObjectURL(file)
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [file])
  return file ? url : null
}

function RetainedNominationPhoto({ attachment }: { attachment: ProjectAttachment }) {
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    setUrl(null)
    setFailed(false)
    // 编辑预览使用现有照片的新签名链接，不重新上传或改变附件记录。
    const request = attachment.storageKey
      ? StorageService.getPresignedUrl('project-attachments', attachment.storageKey)
      : Promise.resolve(attachment.url)
    void Promise.resolve(request).then((value) => { if (active) setUrl(value || null) })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [attachment.storageKey, attachment.url])
  return <Stack gap="xs">
    <Text c="white">{attachment.name || 'Submitted Photo'}</Text>
    {url && !failed ? <Image src={url} alt="Retained Nomination Photo" fit="contain" w="100%" h={280} onError={() => setFailed(true)} />
      : <Text c="white" role="status">{failed ? 'The retained photo could not be previewed. Its saved file is unchanged.' : 'Loading retained photo…'}</Text>}
  </Stack>
}

function PersonalPhotoCrop({ file, language, onConfirm, onClose }: {
  file: File
  language: string
  onConfirm: (file: File) => void
  onClose: () => void
}) {
  const source = usePhotoUrl(file)
  const imageRef = useRef<HTMLImageElement>(null)
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null)
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 })
  const [position, setPosition] = useState({ x: 0, y: 0 })
  const [zoom, setZoom] = useState(1)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)
  const zh = language === 'zh'
  // The same 3:4 viewport and offsets are used for preview and exported pixels.
  const width = 240
  const height = 320
  const scale = dimensions.width ? Math.max(width / dimensions.width, height / dimensions.height) * zoom : 1
  const limitX = Math.max(0, (dimensions.width * scale - width) / 2)
  const limitY = Math.max(0, (dimensions.height * scale - height) / 2)
  const x = Math.max(-limitX, Math.min(limitX, position.x))
  const y = Math.max(-limitY, Math.min(limitY, position.y))

  const confirmCrop = async () => {
    if (!imageRef.current || !dimensions.width || saving) return
    setSaving(true)
    setError(false)
    try {
      const canvas = document.createElement('canvas')
      canvas.width = 600
      canvas.height = 800
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Canvas unavailable')
      context.drawImage(imageRef.current,
        (dimensions.width * scale / 2 - width / 2 - x) / scale,
        (dimensions.height * scale / 2 - height / 2 - y) / scale,
        width / scale, height / scale, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((result) => result ? resolve(result) : reject(new Error('Crop failed')), 'image/webp', 0.85)
      })
      const extension = blob.type === 'image/webp' ? 'webp' : 'png'
      onConfirm(new File([blob], `${file.name.replace(/\.[^.]+$/, '')}-cropped.${extension}`, { type: blob.type }))
    } catch {
      setError(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal opened onClose={() => { if (!saving) onClose() }} title={zh ? '裁剪个人照片' : 'Crop Personal Photo'} centered size="sm"
      closeOnClickOutside={!saving} closeOnEscape={!saving} withCloseButton={!saving}>
      <Stack>
        <Text size="sm">{zh ? '拖动照片调整位置，使用滑块缩放（3:4 证件照比例）。也可用方向键移动照片。' : 'Drag to reposition and use the slider to zoom (3:4 portrait). Arrow keys also move the photo.'}</Text>
        <div
          role="group"
          aria-label={zh ? '照片裁剪区域' : 'Photo crop area'}
          tabIndex={0}
          style={{ width, height, maxWidth: '100%', margin: '0 auto', position: 'relative', overflow: 'hidden', background: '#111', touchAction: 'none', cursor: saving ? 'wait' : 'move', borderRadius: 4 }}
          onPointerDown={(event) => {
            if (saving || !dimensions.width || event.button !== 0) return
            event.currentTarget.setPointerCapture(event.pointerId)
            event.currentTarget.focus()
            drag.current = { x: event.clientX, y: event.clientY, left: x, top: y }
          }}
          onPointerMove={(event) => {
            if (!drag.current || saving) return
            setPosition({
              x: Math.max(-limitX, Math.min(limitX, drag.current.left + event.clientX - drag.current.x)),
              y: Math.max(-limitY, Math.min(limitY, drag.current.top + event.clientY - drag.current.y)),
            })
          }}
          onPointerUp={() => { drag.current = null }}
          onPointerCancel={() => { drag.current = null }}
          onLostPointerCapture={() => { drag.current = null }}
          onKeyDown={(event) => {
            if (saving || !event.key.startsWith('Arrow')) return
            event.preventDefault()
            setPosition({
              x: Math.max(-limitX, Math.min(limitX, x + (event.key === 'ArrowLeft' ? -10 : event.key === 'ArrowRight' ? 10 : 0))),
              y: Math.max(-limitY, Math.min(limitY, y + (event.key === 'ArrowUp' ? -10 : event.key === 'ArrowDown' ? 10 : 0))),
            })
          }}
        >
          {source && <img ref={imageRef} src={source} alt={zh ? '待裁剪照片' : 'Photo to crop'} draggable={false}
            onLoad={(event) => setDimensions({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
            onError={() => { setDimensions({ width: 0, height: 0 }); setError(true) }}
            style={{ position: 'absolute', width: dimensions.width * scale, height: dimensions.height * scale, maxWidth: 'none', left: (width - dimensions.width * scale) / 2 + x, top: (height - dimensions.height * scale) / 2 + y, pointerEvents: 'none', userSelect: 'none' }}
          />}
        </div>
        <Text size="sm">{zh ? '缩放' : 'Zoom'}</Text>
        <Slider thumbLabel={zh ? '照片缩放' : 'Photo zoom'} min={1} max={3} step={0.01} value={zoom} disabled={saving || !dimensions.width}
          onChange={(value) => { setPosition({ x, y }); setZoom(value) }} label={(value) => `${value.toFixed(1)}×`} />
        {error && <Text c="red" size="sm" role="alert">{zh ? '无法读取或裁剪照片，请重试或重新选择照片。' : 'Unable to read or crop the photo. Please retry or choose another photo.'}</Text>}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={saving}>{zh ? '取消' : 'Cancel'}</Button>
          <Button onClick={() => void confirmCrop()} loading={saving} disabled={!dimensions.width}>{zh ? '确认裁剪' : 'Confirm crop'}</Button>
        </Group>
      </Stack>
    </Modal>
  )
}

export function ProjectShowcase({ nominationMode = false, managementMode = false }: { nominationMode?: boolean; managementMode?: boolean }) {
  const { isConnected, subscribeToHackathonUpdates } = useRealtime()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { user } = useAuthStore()
  const { language } = useLanguage()
  const [searchParams, setSearchParams] = useSearchParams()
  const votingPage = !nominationMode && !managementMode
  const requestedAwardId = votingPage ? searchParams.get('awardId') : null
  const [preferredNominationType, setNominationType] = useNominationType()
  const [votingType, setVotingType] = useState<'individual' | 'team'>(() => searchParams.get('type') === 'individual' ? 'individual' : 'team')
  const [submitting, setSubmitting] = useState(false)
  const [recordToDelete, setRecordToDelete] = useState<Project | null>(null)
  const [deletingRecord, setDeletingRecord] = useState(false)
  const [recordError, setRecordError] = useState<string | null>(null)
  const ballotBusy = useRef(false)
  const recordsOpened = searchParams.get('view') === 'voting-records'
  const closeVotingRecords = () => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      next.delete('view')
      return next
    }, { replace: true })
  }
  const nomineeToOpen = searchParams.get('nominee')
  const eligibility = useNominationEligibility()
  const canNominate = eligibility.data?.canSubmit === true
  const canStartNomination = !user || eligibility.data?.canStartNomination === true
  const ownNominations = useQuery({
    queryKey: ['my-nomination-slots', user?.id], queryFn: () => IdeaService.getMyNominations(),
    enabled: nominationMode && Boolean(user), staleTime: 0, retry: false,
  })
  const editId = nominationMode ? searchParams.get('edit') : null
  const resubmissionClosed = useNominationResubmissionClosed(Boolean(editId))
  const [loadedRevision, setLoadedRevision] = useState<Idea | null>(null)
  const revisionSource = loadedRevision?.id === editId ? loadedRevision : null
  const [editError, setEditError] = useState<string | null>(null)
  const [submittedNomination, setSubmittedNomination] = useState<Idea | null>(null)
  const canManageNominees = managementMode && user?.role === 'admin'
  const canDelete = canManageNominees && BD_NOMINATION_DELETION_ENABLED
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [pendingDeletion, setPendingDeletion] = useState<Project[] | 'all' | null>(null)
  const [deleting, setDeleting] = useState(false)
  const deletingRef = useRef(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [deleteSuccess, setDeleteSuccess] = useState<string | null>(null)

  const loadSequence = useRef(0)
  const restoredNominee = useRef<string | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [projects, setProjects] = useState<Project[]>([])
  const [loading, setLoading] = useState(true)
  const [cartOpened, setCartOpened] = useState(false)
  const [locateRequest, setLocateRequest] = useState<{ id: string } | null>(null)
  const [voteError, setVoteError] = useState<string | null>(null)
  const [selectedProject, setSelectedProject] = useState<Project | null>(null)
  const [modalOpened, setModalOpened] = useState(false)
  const selectedPhoto = useShowcasePhoto(selectedProject, modalOpened)
  const [uploading, setUploading] = useState(false)
  const uploadBusy = useRef(false)
  const [individualPreviewOpened, setIndividualPreviewOpened] = useState(false)
  const [individualReviewError, setIndividualReviewError] = useState<string | null>(null)
  const [draftListing, setDraftListing] = useState<{ scope: string; generation: number; drafts: Record<string, TrackDraft> } | null>(null)
  const [teamRestore, setTeamRestore] = useState<{ scope: string; generation: number; data: TeamNominationDraft } | null>(null)
  const [savingDraft, setSavingDraft] = useState(false)
  const [draftNotice, setDraftNotice] = useState<string | null>(null)
  const [submissionDraftWarning, setSubmissionDraftWarning] = useState<string | null>(null)
  const [hackathons, setHackathons] = useState<AwardSummary[]>([])
  const activeAward = votingPage ? votingAward(hackathons, requestedAwardId) : undefined
  const voteRules = activeAward?.votingRules
  const coreTeamMembersLabel = language === 'zh' ? '核心团队成员' : 'Core Team Members'
  const [projectImage, setProjectImage] = useState<File | null>(null)
  const [individualDocument, setIndividualDocument] = useState<File | null>(null)
  const [photoToCrop, setPhotoToCrop] = useState<File | null>(null)
  const photoPreview = usePhotoUrl(projectImage && !validatePersonalPhoto(projectImage) ? projectImage : null)
  const [uploadForm, setUploadForm] = useState<ProjectUploadForm>(emptyUploadForm)
  const nominationType = revisionSource
    ? isTeamNomination(revisionSource) ? 'team' : 'individual'
    : preferredNominationType
  const editingNomination = revisionSource?.category === uploadForm.category ? revisionSource : null
  const nominationTracks = getDigitalPioneerTracks(nominationType)
  const existingNomination = ownNominations.data?.find((idea) => idea.id !== editId
    && occupiesNominationSlot(idea, uploadForm.hackathonId, nominationType === 'team'))
  const replacementBlocked = Boolean(revisionSource?.superseded || existingNomination)
  const draftScopeKey = nominationMode && canStartNomination && user && uploadForm.hackathonId
    && !submittedNomination && !replacementBlocked && (editId ? revisionSource?.id === editId : ownNominations.data)
    ? nominationDraftKey({ userId: user.id, hackathonId: uploadForm.hackathonId, nominationType, editId }) : null
  const currentDraftScope = useRef(draftScopeKey)
  currentDraftScope.current = draftScopeKey
  const draftState = useQuery({
    queryKey: ['nomination-draft-state'],
    queryFn: () => IdeaService.getNominationDraftState(),
    enabled: Boolean(nominationMode && user),
    refetchOnMount: 'always',
    refetchInterval: 30_000,
  })
  const draftGeneration = draftState.isFetchedAfterMount && !draftState.isError ? draftState.data?.generation : undefined
  const currentDraftGeneration = useRef(draftGeneration)
  currentDraftGeneration.current = draftGeneration
  const savedDrafts = draftListing?.scope === draftScopeKey && draftListing?.generation === draftGeneration ? draftListing?.drafts : null
  const individualCategoryForms = useRef(new Map<string, IndividualNominationDraft>())
  const individualDraftKey = user && uploadForm.hackathonId && uploadForm.category ? nominationDraftKey({
    userId: user.id, hackathonId: uploadForm.hackathonId, nominationType: 'individual', editId, category: uploadForm.category,
  }) : null
  const currentDraftKey = useRef(individualDraftKey)
  currentDraftKey.current = individualDraftKey
  const changeNominationCategory = (category: string) => {
    if (!canStartNomination) {
      const message = eligibility.data?.canStartNomination === false ? BD_NOMINATION_MESSAGE
        : eligibility.isError ? 'Unable to verify your nomination eligibility. Please refresh.'
          : 'Checking your nomination eligibility. Please try again in a moment.'
      notifications.show({ message, color: 'orange', autoClose: 4000, className: 'dp-status-toast' })
      return
    }
    if (category === uploadForm.category || uploading || savingDraft || (editId && (revisionSource?.id !== editId || replacementBlocked))) return
    if (individualDraftKey && uploadForm.category) {
      individualCategoryForms.current.set(individualDraftKey, {
        form: uploadForm, photo: projectImage, document: individualDocument,
      })
    }
    const nextKey = user ? nominationDraftKey({
      userId: user.id, hackathonId: uploadForm.hackathonId, nominationType: 'individual', editId, category,
    }) : null
    const cached = nextKey ? individualCategoryForms.current.get(nextKey) : undefined
    setUploadForm(cached?.form ?? { ...emptyUploadForm(), hackathonId: uploadForm.hackathonId, category })
    setProjectImage(cached?.photo ?? null)
    setIndividualDocument(cached?.document ?? null)
    setPhotoToCrop(null)
    setIndividualPreviewOpened(false)
    setTeamRestore(null)
    setDraftNotice(null)
  }
  useEffect(() => {
    setDraftNotice(null)
    if (draftGeneration === undefined) return
    let active = true
    void (async () => {
      if (draftGeneration > 0) await NominationDraftStore.clearEarlierGenerations(draftGeneration)
      if (!active || !draftScopeKey) return
      const drafts = await NominationDraftStore.list<TrackDraft['data']>(draftScopeKey, nominationTracks.map((track) => track.value), draftGeneration)
      if (active) setDraftListing((current) => ({
        scope: draftScopeKey,
        generation: draftGeneration,
        drafts: current?.scope === draftScopeKey && current.generation === draftGeneration ? { ...drafts, ...current.drafts } : drafts,
      }))
    })().catch(() => { if (active) setDraftNotice('Saved drafts are unavailable in this browser. Your form is still editable.') })
    return () => { active = false }
  }, [draftScopeKey, nominationTracks, draftGeneration])

  const recordSavedDraft = (category: string, draft: TrackDraft) => {
    if (!draftScopeKey || currentDraftScope.current !== draftScopeKey
        || draftGeneration === undefined || currentDraftGeneration.current !== draftGeneration) return
    setDraftListing((current) => ({
      scope: draftScopeKey,
      generation: draftGeneration,
      drafts: { ...(current?.scope === draftScopeKey && current.generation === draftGeneration ? current.drafts : {}), [category]: draft },
    }))
  }

  const saveIndividualDraft = async () => {
    if (!individualDraftKey || draftGeneration === undefined || savingDraft || uploading) return
    const key = individualDraftKey
    setSavingDraft(true)
    setDraftNotice(null)
    try {
      const saved = await NominationDraftStore.save<IndividualNominationDraft>(key, {
        form: { ...uploadForm }, photo: projectImage, document: individualDocument,
        approvalVersion: revisionSource?.approvalVersion,
      }, draftGeneration)
      recordSavedDraft(uploadForm.category, saved)
      if (currentDraftKey.current === key && currentDraftGeneration.current === draftGeneration) {
        setDraftNotice('Draft saved successfully.')
        notifications.show({ message: 'Draft saved successfully.', color: 'green', autoClose: 4000, className: 'dp-status-toast' })
      }
    } catch {
      if (currentDraftKey.current === key) setDraftNotice('Unable to save the draft. Keep this page open and try again.')
    } finally { setSavingDraft(false) }
  }

  const restoreDraft = (category: string, { data }: TrackDraft) => {
    if (!draftScopeKey || draftGeneration === undefined || uploading || savingDraft) return
    if (editId && data.approvalVersion !== revisionSource?.approvalVersion) {
      setDraftNotice('This draft belongs to an earlier revision. Edit the current nomination to save a new draft.')
      return
    }
    changeNominationCategory(category)
    if ('form' in data) {
      setUploadForm({ ...data.form, hackathonId: uploadForm.hackathonId, category })
      setProjectImage(data.photo)
      setIndividualDocument(data.document)
      setPhotoToCrop(null)
      setIndividualPreviewOpened(false)
    } else {
      setTeamRestore({ scope: draftScopeKey, generation: draftGeneration, data: { ...data, category } })
    }
    setDraftNotice('Draft restored. Review the information before submitting.')
  }

  const markNominationSubmitted = (idea: Idea, warning?: string) => {
    setSubmissionDraftWarning(warning ?? null)
    setSubmittedNomination(idea)
    queryClient.setQueryData<Idea[]>(['my-nomination-slots', user?.id], (current) =>
      [idea, ...(current ?? []).filter((item) => item.id !== idea.id)])
    void queryClient.invalidateQueries({ queryKey: ['nomination-inbox', user?.id, false] })
    void ownNominations.refetch()
  }
  useEffect(() => {
    if (!editId || !user || !canStartNomination || resubmissionClosed) return
    let active = true
    setEditError(null)
    setLoadedRevision(null)
    void IdeaService.getIdea(editId).then((idea) => {
      if (!active) return
      if (idea.createdBy !== user.id || idea.approvalStatus !== 'rejected') throw new Error('Only your rejected nominations can be revised here.')
      if (idea.superseded) throw new Error('A newer nomination has replaced this submission.')
      const sections = parseNominationDescription(idea.description)
      const formats = idea.projectAttachments?.find((item) => item.type === 'nomination')?.formattedAnswers
      const readAnswer = (index: 0 | 1 | 2) => formats
        ? answerText(formats[index])
        : sections.find((section) => section.heading === nominationHeadings[index])?.body ?? ''
      setLoadedRevision(idea)
      setUploadForm({
        hackathonId: idea.hackathonId,
        category: idea.category,
        executiveSummary: readAnswer(0),
        achievementImpact: readAnswer(1),
        cultureDemonstration: readAnswer(2),
        formats,
        technologies: idea.tags.join(', '),
      })
    }).catch((error) => { if (active) setEditError(error instanceof Error ? error.message : 'Unable to load your nomination.') })
    return () => { active = false }
  }, [editId, user, canStartNomination, resubmissionClosed])
  const [assignedJudgeHackathons, setAssignedJudgeHackathons] = useState<Set<string>>(new Set())
  const projectAwardId = selectedProject?.hackathon_id
  const canOpenScoring = Boolean(user && projectAwardId && (
    user.role === 'admin' || user.role === 'manager' || assignedJudgeHackathons.has(projectAwardId)
  ))
  const checkOwnScoring = Boolean(canOpenScoring && selectedProject?.createdBy === user?.id
    && hackathons.some((award) => award.id === projectAwardId && award.votingRules?.digitalPioneer))
  const { data: eligibleScoringIds } = useQuery({
    queryKey: ['eligible-scoring-nominations', projectAwardId, user?.id],
    queryFn: () => JudgingService.getEligibleNominations(projectAwardId!),
    enabled: modalOpened && checkOwnScoring,
  })
  const [filters, setFilters] = useState<NominationFilterValues>({
    search: '',
    category: '',
    department: '',
  })

  const loadProjects = useCallback(async () => {
      const sequence = ++loadSequence.current
      setLoading(true)
      setLoadError(false)
      try {
        if (!user) {
          const awards = await getAllPages((page) => PublicAwardService.getAwards(page))
          if (sequence !== loadSequence.current) return
          setHackathons(awards)
          const visible = awardsToLoad(awards, votingPage, requestedAwardId)
          const nominations = await Promise.all(visible.map((award) => getAllPages((page) => PublicAwardService.getNominations(award.id, page))))
          if (sequence !== loadSequence.current) return
          setProjects(nominations.flat().map((nomination) => ({ ...nomination, technologies: parseNominationTags(nomination.technologies.join(','), /[,，、]/), user_vote: false, nomination_type: nomination.nomination_type ?? 'individual' })))
          return
        }
        const loadedHackathons = await getAllPages((page) => HackathonService.getHackathons(page, 100))
        if (sequence !== loadSequence.current) return
        setHackathons(loadedHackathons)
        const currentAward = loadedHackathons.find((award) => award.status === 'running') ?? loadedHackathons[0]
        setUploadForm((current) => current.hackathonId || loadedHackathons.length === 0
          ? current
          : { ...current, hackathonId: currentAward.id })
        if (nominationMode) return

        // Share requests within this refresh only, so votes and account changes stay fresh.
        const profiles = new Map<string, ReturnType<typeof ProfileService.getProfile>>()
        const getProfile = (id: string) => {
          let request = profiles.get(id)
          if (!request) {
            request = ProfileService.getProfile(id)
            profiles.set(id, request)
          }
          return request.catch(() => null)
        }
        const visible = awardsToLoad(loadedHackathons, votingPage, requestedAwardId)
        const hackathonData = await Promise.all(visible.map(async (hackathon) => {
          const ideasPage = await getAllPages((page) => canManageNominees
            ? IdeaService.getManagedNominations(hackathon.id, page)
            : IdeaService.getIdeas(hackathon.id, page, 100, !managementMode))
          const usedTeamIds = new Set(ideasPage.filter((idea) => !idea.projectAttachments?.some((item) => item.type === 'nomination' && item.name != null)).map((idea) => idea.teamId).filter(Boolean))
          const teams = usedTeamIds.size ? await TeamService.getTeams(hackathon.id) : []
          const teamsById = new Map(teams.map((team) => [team.id, team]))
          const teamsWithMembers = await Promise.all(teams.filter((team) => usedTeamIds.has(team.id)).map(async (team) => ({
            team,
            members: await TeamService.getTeamMembers(team.id).catch(() => []),
          })))
          const membersByTeam = new Map(teamsWithMembers.map(({ team, members }) => [team.id, members]))

          const projectList = await Promise.all(ideasPage.map(async (idea): Promise<Project> => {
            const nomination = idea.projectAttachments?.find((attachment) => attachment.type === 'nomination')
            const team = idea.teamId ? teamsById.get(idea.teamId) : undefined
            const members = team ? membersByTeam.get(team.id) ?? [] : []
            const firstMember = members[0]
            const screenshots = (idea.projectAttachments ?? [])
              .filter((attachment) => attachment.type === 'screenshot')
            const creatorProfile = firstMember || nomination?.name != null
              ? null
              : await getProfile(idea.createdBy)
            const nominationType = idea.teamId || nomination?.nominationType === 'team' ? 'team' : 'individual'
            const nomineeId = nomination?.nomineeUserId ?? (nomination?.name ? undefined : firstMember?.userId ?? idea.createdBy)
            const [nomineeProfile, memberProfile] = await Promise.all([
              !managementMode && nomineeId && idea.nomineeFullName == null ? getProfile(nomineeId) : null,
              firstMember && nomination?.name == null ? getProfile(firstMember.userId) : null,
            ])
            const fullName = (idea.nomineeFullName ?? nomineeNameFromEmail(nomineeProfile?.email)) || undefined
            const nomineeName = fullName ?? nomination?.name ?? memberProfile?.name ?? firstMember?.userId ?? creatorProfile?.name ?? team?.name ?? 'Individual Nominee'

            return {
              id: idea.id,
              createdBy: idea.createdBy,
              nomination_type: nominationType,
              documents: idea.projectAttachments?.filter((item) => item.type === 'document') ?? [],
              formattedAnswers: nomination?.formattedAnswers,
              title: nominationType === 'individual' ? fullName ?? idea.title : idea.title,
              description: idea.description,
              nominee_org_code: nomination?.nomineeOrgCode ?? '',
              nominee_name: nomineeName,
              coreTeamMembers: hackathon.votingRules?.digitalPioneer && nominationType === 'team' && nomination?.coreTeamMembers
                ? otherCoreTeamMembers(nomination.coreTeamMembers, nomineeName, nomination.nominatorName ?? '') : undefined,
              hackathon_id: hackathon.id,
              category: normalizeDigitalPioneerTrack(idea.category, idea.tags ?? []),
              technologies: parseNominationTags((idea.tags ?? []).join(','), /[,，、]/),
              github_url: idea.repositoryUrl ?? undefined,
              demo_url: idea.demoUrl ?? undefined,
              photos: screenshots.some((attachment) => attachment.storageKey) ? screenshots : undefined,
              images: screenshots.some((attachment) => attachment.storageKey)
                ? (idea.attachments ?? []).filter(Boolean) : [...screenshots.map((photo) => photo.url), ...(idea.attachments ?? [])].filter(Boolean),
              votes: idea.votes ?? 0,
              user_vote: idea.userHasVoted ?? false,
              status: idea.status,
              approvalStatus: idea.approvalStatus,
              created_at: idea.createdAt,
              submission_date: idea.updatedAt,
            }
          }))

          return { projectList }
        }))
        if (sequence !== loadSequence.current) return
        setProjects(hackathonData.flatMap(({ projectList }) => projectList))
      } catch (error) {
        if (sequence !== loadSequence.current) return
        setLoadError(true)
        console.error('Error loading projects:', error)
        notifications.show({
          title: 'Unable to load nominations',
          message: 'Refresh the page to try again.',
          color: 'red',
        })
      } finally {
        if (sequence === loadSequence.current) setLoading(false)
      }
  }, [user, nominationMode, managementMode, canManageNominees, requestedAwardId, votingPage])

  useEffect(() => {
    setRecordToDelete(null)
    setRecordError(null)
    setProjects([])
    setHackathons([])
    restoredNominee.current = null
    setAssignedJudgeHackathons(new Set())
    setUploadForm(emptyUploadForm())
    individualCategoryForms.current.clear()
    setProjectImage(null)
    setIndividualDocument(null)
    setIndividualPreviewOpened(false)
    setSelectedProject(null)
    setModalOpened(false)
    setCartOpened(false)
    setVoteError(null)
    setSelectedIds(new Set())
    setPendingDeletion(null)
    setDeleteError(null)
    setDeleteSuccess(null)
    void loadProjects()
    return () => { loadSequence.current += 1 }
  }, [loadProjects, user?.id])

  const nominationTags = parseNominationTags(uploadForm.technologies)
  const tooManyTags = nominationTags.length > 5
  const photoError = validatePersonalPhoto(projectImage)
  const documentError = validateNominationPdf(individualDocument)

  const handleProjectUpload = async (confirmed = false) => {
    if (!user || !canNominate || uploading || uploadBusy.current || ownNominations.isPending || ownNominations.isError || replacementBlocked) return
    if (editId && revisionSource?.id !== editId) return
    const missing = [
      !uploadForm.hackathonId && 'award',
      !uploadForm.category.trim() && 'award category',
      !uploadForm.executiveSummary.trim() && 'executive summary',
      !uploadForm.achievementImpact.trim() && 'business impact',
      !uploadForm.cultureDemonstration.trim() && 'culture example',
      !projectImage && !editingNomination?.projectAttachments?.some((item) => item.type === 'screenshot') && 'your photo',
    ].filter(Boolean)
    if (missing.length) {
      notifications.show({
        title: 'Missing Information',
        message: `Please add: ${missing.join(', ')}.`,
        color: 'orange',
        className: 'dp-status-toast dp-missing-information-toast',
      })
      return
    }

    if (photoError || documentError) {
      notifications.show({ title: 'Invalid upload', message: photoError || documentError, color: 'orange' })
      return
    }

    if (tooManyTags) {
      notifications.show({ title: 'Too many tags', message: tagHint, color: 'orange' })
      return
    }

    // 第一次点击仅展示完整预览，二次确认后才沿用原有上传和审批提交流程。
    setIndividualReviewError(null)
    if (!confirmed) { setIndividualPreviewOpened(true); return }

    const nomineeUserId = user.id
    const nomineeName = user.name
    uploadBusy.current = true
    setUploading(true)
    try {
      const technologies = nominationTags
      const description = [
        `Executive Summary\n${uploadForm.executiveSummary.trim()}`,
        `Details of Your Core Achievement in 2026 and Business Impact (including financial figures)\n${uploadForm.achievementImpact.trim()}`,
        `How You Demonstrate Bosch China Culture (Especially in Your Applied Category)\n${uploadForm.cultureDemonstration.trim()}`,
      ].join('\n\n')
      const prefix = `nominations/${uploadForm.hackathonId}/${user.id}`
      const [uploadedImage, uploadedDocument] = await Promise.all([
        projectImage ? StorageService.uploadFile(projectImage, 'project-attachments', prefix) : null,
        individualDocument ? StorageService.uploadFile(individualDocument, 'project-attachments', prefix) : null,
      ])
      const payload: CreateIdeaInput = {
        title: nomineeName,
        description,
        hackathonId: uploadForm.hackathonId,
        category: uploadForm.category.trim(),
        tags: technologies,
        status: 'submitted',
        projectAttachments: [{ type: 'nomination', nominationType: 'individual', url: '', name: nomineeName, nomineeUserId,
          formattedAnswers: formattedAnswers([uploadForm.executiveSummary, uploadForm.achievementImpact, uploadForm.cultureDemonstration], uploadForm.formats) },
          ...(uploadedImage && projectImage ? [{ type: 'screenshot' as const, url: uploadedImage.url, name: projectImage.name, storageKey: uploadedImage.key }]
            : editingNomination?.projectAttachments?.filter((item) => item.type === 'screenshot') ?? []),
          ...(uploadedDocument && individualDocument ? [{ type: 'document' as const, url: uploadedDocument.url, name: individualDocument.name, storageKey: uploadedDocument.key }]
            : editingNomination?.projectAttachments?.filter((item) => item.type !== 'nomination' && item.type !== 'screenshot') ?? []),
        ],
      }
      const submitted = editingNomination
        ? await IdeaService.updateIdea(editingNomination.id, { ...payload, approvalVersion: editingNomination.approvalVersion })
        : await IdeaService.createIdea({ ...payload, ...(revisionSource && {
          replaces: { id: revisionSource.id, version: revisionSource.approvalVersion ?? 0 },
        }) })
      markNominationSubmitted(submitted)
      setIndividualPreviewOpened(false)
      if (individualDraftKey) {
        await NominationDraftStore.remove(individualDraftKey, draftGeneration).catch(() => {
          setSubmissionDraftWarning('Your nomination was submitted, but its saved draft could not be removed.')
        })
      }
      setIndividualDocument(null)

      notifications.show({
        title: 'Nomination submitted',
        message: 'The nomination is now available for review.',
        color: 'green',
      })
      setProjectImage(null)
      setUploadForm(emptyUploadForm())
    } catch (error) {
      const gatewayMessage = nominationGatewayError(error)
      const message = error instanceof Error ? error.message : 'Unable to submit the nomination'
      if (gatewayMessage || isNomineeDepartmentWarning(message)) {
        setIndividualReviewError(gatewayMessage ?? message)
      } else {
        notifications.show({ title: 'Submission failed', message, color: 'red' })
      }
    } finally {
      uploadBusy.current = false
      setUploading(false)
    }
  }

  const refreshVoteState = async (ids: string[], sequence: number) => {
    const awardIds = [...new Set(projects.filter((project) => ids.includes(project.id)).map((project) => project.hackathon_id))]
    for (const awardId of awardIds) {
      void queryClient.invalidateQueries({ queryKey: ['score-summary', awardId] })
      void queryClient.invalidateQueries({ queryKey: ['judging-ideas', awardId], refetchType: 'none' })
    }
    try {
      const pages = await Promise.all(awardIds.map((awardId) => getAllPages((page) => IdeaService.getIdeas(awardId, page, 100))))
      if (sequence !== loadSequence.current) return
      const votes = new Map(pages.flat().map((idea) => [idea.id, { votes: idea.votes ?? 0, user_vote: idea.userHasVoted ?? false }]))
      setProjects((current) => current.map((project) => ({ ...project, ...votes.get(project.id) })))
      setSelectedProject((current) => current ? { ...current, ...votes.get(current.id) } : null)
    } catch {
      if (sequence === loadSequence.current) notifications.show({
        title: 'Votes saved', message: 'Unable to refresh the latest totals. Refresh the page to retry.', color: 'orange',
      })
    }
  }

  useEffect(() => {
    if (!activeAward?.votingRules || loading || loadError) return
    let active = true
    let running = false
    const sequence = loadSequence.current
    const refresh = async () => {
      if (document.visibilityState === 'hidden' || running || ballotBusy.current) return
      running = true
      try {
        const ideas = user
          ? (await getAllPages((page) => IdeaService.getIdeas(activeAward.id, page, 100))).map((idea) => ({ id: idea.id, votes: idea.votes ?? 0, user_vote: idea.userHasVoted ?? false }))
          : (await getAllPages((page) => PublicAwardService.getNominations(activeAward.id, page))).map((idea) => ({ id: idea.id, votes: idea.votes ?? 0, user_vote: false }))
        if (!active || sequence !== loadSequence.current) return
        const counts = new Map(ideas.map((idea) => [idea.id, { votes: idea.votes, user_vote: idea.user_vote }]))
        setProjects((current) => current.map((project) => ({ ...project, ...counts.get(project.id) })))
        setSelectedProject((current) => current ? { ...current, ...counts.get(current.id) } : null)
      } catch { /* Existing totals remain visible; the next refresh can retry. */ }
      finally { running = false }
    }
    const timer = window.setInterval(() => void refresh(), 30_000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh) }
  }, [loading, loadError, activeAward, user])

  useEffect(() => {
    if (!activeAward?.votingRules || !isConnected) return
    return subscribeToHackathonUpdates(activeAward.id, (event) => {
      if (event.event !== 'VOTE_UPDATED' || typeof event.ideaId !== 'string' || typeof event.voteCount !== 'number' || event.voteCount < 0) return
      const count = event.voteCount
      setProjects((current) => current.map((item) => item.id === event.ideaId ? { ...item, votes: count } : item))
      setSelectedProject((current) => current && current.id === event.ideaId ? { ...current, votes: count } : current)
    }) ?? undefined
  }, [activeAward, isConnected, subscribeToHackathonUpdates])

  const handleVote = async (projectId: string) => {
    const project = projects.find((item) => item.id === projectId && item.hackathon_id === activeAward?.id)
    if (!voteRules || !project) return
    if (!user) {
      const destination = new URLSearchParams({ nominee: projectId, awardId: project.hackathon_id })
      navigate(`/login?redirect=${encodeURIComponent('/projects?' + destination)}`)
      return
    }
    if (ballotBusy.current || loading || loadError) return
    const removing = Boolean(project.user_vote)
    const sequence = loadSequence.current
    ballotBusy.current = true
    setSubmitting(true)
    setVoteError(null)
    try {
      if (removing) await IdeaService.deleteVoteRecord(project.hackathon_id, projectId)
      else await IdeaService.submitVotes(project.hackathon_id, [projectId])
      if (sequence !== loadSequence.current) return
      setProjects((current) => current.map((item) => item.id === projectId
        ? { ...item, user_vote: !removing, votes: Math.max(0, item.votes + (removing ? -1 : 1)) } : item))
      setSelectedProject((current) => current?.id === projectId
        ? { ...current, user_vote: !removing, votes: Math.max(0, current.votes + (removing ? -1 : 1)) } : current)
      if (!voteRules.digitalPioneer) setCartOpened(true)
      await refreshVoteState([projectId], sequence)
    } catch (error) {
      if (sequence === loadSequence.current) {
        if (error instanceof ApiError && error.status === 403 && error.message === BD_VOTING_MESSAGE) {
          notifications.show({ message: BD_VOTING_MESSAGE, color: 'orange', autoClose: 4000 })
        } else {
          setVoteError(error instanceof Error ? error.message : 'Unable to update your vote. Please try again.')
        }
      }
    } finally {
      ballotBusy.current = false
      setSubmitting(false)
    }
  }

  const deleteVotingRecord = async () => {
    if (!user || !recordToDelete || recordToDelete.hackathon_id !== activeAward?.id || ballotBusy.current) return
    const sequence = loadSequence.current
    const id = recordToDelete.id
    ballotBusy.current = true
    setDeletingRecord(true)
    setRecordError(null)
    try {
      await IdeaService.deleteVoteRecord(recordToDelete.hackathon_id, id)
      if (sequence !== loadSequence.current) return
      setProjects((current) => current.map((project) => project.id === id
        ? { ...project, user_vote: false, votes: Math.max(0, project.votes - 1) } : project))
      setSelectedProject((project) => project?.id === id
        ? { ...project, user_vote: false, votes: Math.max(0, project.votes - 1) } : project)
      setRecordToDelete(null)
      await refreshVoteState([id], sequence)
    } catch (error) {
      if (sequence !== loadSequence.current) return
      setRecordError(error instanceof Error ? error.message : 'Unable to delete your voting record. Please try again.')
    } finally {
      ballotBusy.current = false
      setDeletingRecord(false)
    }
  }

  useEffect(() => {
    if (!nomineeToOpen) { restoredNominee.current = null; return }
    if (loading || restoredNominee.current === nomineeToOpen) return
    const nomination = projects.find((project) => project.id === nomineeToOpen)
    if (nomination) {
      restoredNominee.current = nomineeToOpen
      setSelectedProject(nomination)
      setModalOpened(true)
    }
  }, [nomineeToOpen, loading, projects])

  const filteredProjects = useMemo(() => {
    return projects.filter(project => {
      const matchesSearch = project.title.toLowerCase().includes(filters.search.toLowerCase()) ||
                           project.description.toLowerCase().includes(filters.search.toLowerCase()) ||
                           project.nominee_name.toLowerCase().includes(filters.search.toLowerCase()) ||
                           project.nominee_org_code.toLowerCase().includes(filters.search.toLowerCase())
      
      const matchesCategory = !filters.category || project.category === filters.category
      const matchesDepartment = !filters.department || project.nominee_org_code.split('-')[0] === filters.department
      
      return (canManageNominees || project.nomination_type === votingType) && matchesSearch && matchesCategory && matchesDepartment
    })
  }, [projects, filters, canManageNominees, votingType])

  const submittedProjects = projects.filter((project) => project.user_vote)
  const currentTypeVoteCount = submittedProjects.filter((project) => project.nomination_type === votingType).length
  const locateVotedProject = (project: Project) => {
    setVotingType(project.nomination_type)
    setFilters({ search: '', category: '', department: '' })
    setLocateRequest({ id: project.id })
    // 小屏幕先收起浮层，避免遮挡定位后的卡片。
    if (window.matchMedia('(max-width: 767px)').matches) setCartOpened(false)
  }
  useEffect(() => {
    if (!locateRequest || loading) return
    const card = document.getElementById(`nominee-card-${locateRequest.id}`)
    if (!card) return
    card.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'center' })
    card.focus({ preventScroll: true })
    setLocateRequest(null)
  }, [locateRequest, filteredProjects, loading])
  const typeProjects = canManageNominees ? projects : projects.filter((project) => project.nomination_type === votingType)
  const departments = useMemo(
    () => [...new Set(projects.map((project) => project.nominee_org_code.split('-')[0]).filter(Boolean))].sort(),
    [projects]
  )
  const selectedNominationTrack = nominationTracks.find(
    (track) => track.value === uploadForm.category
  )

  const openProjectModal = (project: Project) => {
    setSelectedProject(project)
    setModalOpened(true)
    if (user?.role === 'participant' && !assignedJudgeHackathons.has(project.hackathon_id)) {
      void JudgingService.getJudges(project.hackathon_id).then((judges) => {
        if (judges.some((judge) => judge.userId === user.id)) {
          setAssignedJudgeHackathons((current) => new Set(current).add(project.hackathon_id))
        }
      }).catch(() => undefined)
    }
  }

  const requestDeletion = (targets: Project[] | 'all') => {
    if (!canDelete || deletingRef.current || (targets !== 'all' && !targets.length)) return
    setDeleteError(null)
    setDeleteSuccess(null)
    setPendingDeletion(targets)
  }

  const confirmDeletion = async () => {
    if (!canDelete || deletingRef.current || !pendingDeletion) return
    deletingRef.current = true
    setDeleting(true)
    setDeleteError(null)
    const all = pendingDeletion === 'all'
    const ids = pendingDeletion === 'all' ? [] : pendingDeletion.map((project) => project.id)
    let deletedCount = ids.length
    const sequence = loadSequence.current
    try {
      if (all) {
        const result = await IdeaService.deleteAllNominations()
        deletedCount = result.deletedCount
        await queryClient.cancelQueries({ queryKey: ['nomination-draft-state'] })
        queryClient.setQueryData(['nomination-draft-state'], { generation: result.generation })
        void NominationDraftStore.clearEarlierGenerations(result.generation).catch(() => {})
      } else if (ids.length === 1) await IdeaService.deleteIdea(ids[0])
      else await IdeaService.deleteIdeas(ids)
      for (const key of ['nomination-inbox', 'my-nomination-slots', 'judging-ideas']) {
        void queryClient.invalidateQueries({ queryKey: [key] })
      }
      if (sequence !== loadSequence.current) return
      // Apply only committed deletions; all counts and the vote cart derive from this list.
      const deletedIds = new Set(ids)
      setProjects((current) => all ? [] : current.filter((project) => !deletedIds.has(project.id)))
      setSelectedIds((current) => new Set(all ? [] : [...current].filter((id) => !deletedIds.has(id))))
      if (selectedProject && (all || deletedIds.has(selectedProject.id))) {
        setSelectedProject(null)
        setModalOpened(false)
      }
      setPendingDeletion(null)
      setDeleteSuccess(language === 'zh'
        ? `已删除 ${deletedCount} 条提名。${all ? '旧草稿会在用户下次同步时清除。' : ''}`
        : `Deleted ${deletedCount} nomination(s).${all ? ' Saved drafts will be cleared when users next sync.' : ''}`)
    } catch (error) {
      if (sequence !== loadSequence.current) return
      setDeleteError(error instanceof Error ? error.message : (language === 'zh' ? '删除失败，请重试。' : 'Unable to delete nominations. Please try again.'))
    } finally {
      deletingRef.current = false
      setDeleting(false)
    }
  }

  if (nominationMode) {
    const submittedMetadata = submittedNomination?.projectAttachments?.find((item) => item.type === 'nomination')
    const submittedIsTeam = Boolean(submittedNomination?.teamId || submittedMetadata?.nominationType === 'team')
    if (submittedNomination) return <Container size={1240} py="xl" className="dp-page"><Card className="dp-form-shell dp-light-surface" p="xl"><Stack gap="lg">
      <Title order={2}>Nomination Submitted Successfully</Title>
      <Button w="fit-content" onClick={() => navigate('/my-nominations')}>My Nominations</Button>
      <Title order={3}>{DIGITAL_PIONEER_TRACKS.find((track) => track.value === submittedNomination.category)?.label ?? submittedNomination.category}</Title>
      {submittedIsTeam
        ? <Text>Project Name: {submittedMetadata?.projectName?.trim() || submittedNomination.title}</Text>
        : <Text>Name: {user?.email ?? submittedNomination.title}</Text>}
      <Text>Your nomination has been submitted.</Text>
      {submissionDraftWarning && <Text role="status">{submissionDraftWarning}</Text>}
      <NominationProgress idea={submittedNomination} />
      {submittedNomination.approvalStatus && <Text>Your Nominating HoD will review the information you submitted. Check My nominations for the decision and any requested changes.</Text>}
      <Button variant="light" w="fit-content" onClick={() => navigate('/')}>Home</Button>
    </Stack></Card></Container>
    if (resubmissionClosed) return <Container className="dp-page" py="xl">
      <Alert color="orange" role="alert" styles={{ message: { color: 'white' } }}>{nominationResubmissionClosedMessage}</Alert>
      <Button mt="md" onClick={() => navigate('/my-nominations')}>My Nominations</Button>
    </Container>
    return (
      <Container size={1240} py={{ base: 'md', md: 'xl' }} className="dp-page dp-nomination-page">
        {photoToCrop && <PersonalPhotoCrop file={photoToCrop} language={language}
          onClose={() => setPhotoToCrop(null)}
          onConfirm={(file) => { setProjectImage(file); setPhotoToCrop(null) }} />}
        <NominationReview opened={individualPreviewOpened} title="Review Individual Nomination" busy={uploading} canSubmit={canNominate} submissionError={individualReviewError}
          onClose={() => setIndividualPreviewOpened(false)} onConfirm={() => void handleProjectUpload(true)}>
          <Stack gap="lg" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            <Title order={3}>{selectedNominationTrack?.label}</Title>
            <Text><strong>Name:</strong> {user?.email}</Text>
            <Text><strong>Nomination Type:</strong> Individual</Text>
            {photoPreview ? <Image src={photoPreview} alt="Nomination Review Photo" fit="contain" w="100%" h={280} />
              : editingNomination?.projectAttachments?.filter((item) => item.type === 'screenshot').map((item) => <RetainedNominationPhoto key={item.storageKey ?? item.url} attachment={item} />)}
            {([0, 1, 2] as const).map((index) => <section key={nominationHeadings[index]}>
              <Title order={4}>{nominationHeadings[index]}</Title>
              <NominationAnswerBody text={uploadForm[individualAnswerFields[index]]} format={uploadForm.formats?.[index]} />
            </section>)}
            {nominationTags.length > 0 && <div><Title order={4}>Tags</Title><Text>{nominationTags.join(', ')}</Text></div>}
            {individualDocument ? <LocalNominationAttachment file={individualDocument} />
              : editingNomination?.projectAttachments?.filter((item) => item.type === 'document').map((item) => <NominationEvidence key={item.storageKey ?? item.url} attachment={item} />)}
          </Stack>
        </NominationReview>
        <section className="dp-nomination-flow" aria-labelledby="track-choice-title">
          {eligibility.isError && <Alert color="red">Unable to verify your nomination eligibility. Please refresh.</Alert>}
          {eligibility.data && !canNominate && (canStartNomination || editId) && <Alert color="orange">{eligibility.data.message || 'Your signed-in account could not be matched to an eligible employee and Nominating HoD.'}</Alert>}
          {editError && <Alert color="red">{editError}</Alert>}
          {editId && canStartNomination && !revisionSource && !editError && <Text>Loading your submitted nomination…</Text>}
          {revisionSource?.approvalReason && <Alert color="orange" title="Requested Changes" styles={{ message: { color: 'white' } }}>
            {revisionSource.approvalReason}
          </Alert>}
          {revisionSource && !editingNomination && <Alert color="blue" styles={{ message: { color: 'white' } }}>
            Submitting in this track will replace your rejected nomination. You can still view the original in My Nominations.
          </Alert>}
          <div className="dp-flow-heading">
            <div>
              <Title id="track-choice-title" order={2}>Start Your Nomination</Title>
            </div>
            <Button.Group className="dp-type-switch" aria-label="Nomination type">
              {(['team', 'individual'] as const).map((type) => <Button key={type} radius="xl"
                variant={nominationType === type ? 'filled' : 'outline'} aria-pressed={nominationType === type}
                disabled={Boolean(editId) || uploading} onClick={() => { setTeamRestore(null); setNominationType(type) }}>
                {type === 'individual' ? 'Individual' : 'Team'}
              </Button>)}
            </Button.Group>
          </div>

          {replacementBlocked ? <Alert color="grape" className="dp-existing-nomination" title="Nomination Already Submitted">
            <Group justify="space-between">
              <Text>You can submit one Individual nomination and one Team nomination per award, across all categories.</Text>
              <Button onClick={() => navigate('/my-nominations')}>My Nominations</Button>
            </Group>
          </Alert> : Boolean(ownNominations.data?.length) && <Group>
            <Button onClick={() => navigate('/my-nominations')}>My Nominations</Button>
          </Group>}

          {savedDrafts && nominationTracks.some((track) => savedDrafts[track.value]) && <Stack gap="xs" mb="md">
            {nominationTracks.map((track) => {
              const draft = savedDrafts[track.value]
              if (!draft) return null
              return <Alert key={track.value} color="blue" styles={{ message: { color: 'white' } }}>
                <Group role="group" aria-label={track.label} justify="space-between" gap="sm">
                  <Text fw={700}>
                    Saved {nominationType === 'team' ? 'Teams' : 'Individual'} Draft is available for {track.label} from {new Date(draft.savedAt).toLocaleString()}.
                  </Text>
                  <Button variant="white" c="#111" disabled={uploading || savingDraft}
                    onClick={() => restoreDraft(track.value, draft)}>Restore Draft</Button>
                </Group>
              </Alert>
            })}
          </Stack>}
          {draftNotice && <Text c="white" role="status">{draftNotice}</Text>}
          {draftState.isError && <Text c="white" role="status">Unable to check saved drafts. Refresh to try again.</Text>}

          <div className="dp-nomination-tracks" role="radiogroup" aria-label="Nomination track">
            {nominationTracks.map((track) => {
              const isSelected = track.value === uploadForm.category
              return (
                <UnstyledButton
                  key={track.value}
                  className="dp-track dp-nomination-track"
                  data-active={isSelected}
                  role="radio"
                  aria-checked={isSelected}
                  aria-controls="nomination-track-description nomination-form"
                  aria-expanded={isSelected}
                  disabled={uploading || savingDraft || (Boolean(editId) && (!revisionSource || replacementBlocked))}
                  onClick={() => changeNominationCategory(track.value)}
                >
                  <span className="dp-nomination-track__topline">
                    <span aria-hidden="true" />
                    <span className="dp-nomination-track__check" aria-hidden="true">
                      {isSelected ? <IconCheck size={15} stroke={2.4} /> : null}
                    </span>
                  </span>
                  <span className="dp-nomination-track__name">{track.label}</span>
                  <span className="dp-nomination-track__description" lang="zh">{track.labelZh}</span>
                </UnstyledButton>
              )
            })}
          </div>

          {canStartNomination && selectedNominationTrack && (
            <div id="nomination-track-description" className="dp-fieldset" translate="no" aria-live="polite">
              <Title order={3}>{selectedNominationTrack.label}</Title>
              <Text mt="sm" lang="zh">{selectedNominationTrack.labelZh}</Text>
              <AwardCriteriaList standards={selectedNominationTrack.standards} compact />
            </div>
          )}

          {replacementBlocked ? null : !selectedNominationTrack ? (
            <div className="dp-track-gate" role="status">
              <Text fw={650}>Choose a track to begin</Text>
            </div>
          ) : !canStartNomination ? null : loading ? (
            <div className="dp-track-gate" role="status">
              <Text fw={650}>Preparing the nomination form…</Text>
            </div>
          ) : loadError ? (
            <Alert color="red" icon={<IconInfoCircle size={18} />} mt="lg" styles={{ message: { color: 'white' } }}>
              Unable to load nominations. Refresh the page to try again.
            </Alert>
          ) : hackathons.length === 0 ? (
            <Alert color="orange" icon={<IconInfoCircle size={18} />} mt="lg" styles={{ message: { color: 'white' } }}>
              No nomination window is currently open.
            </Alert>
          ) : user && ownNominations.isPending ? <Text role="status">Checking your existing nominations…</Text>
            : user && ownNominations.isError ? <Alert color="red">Unable to verify your existing nominations. <Button variant="subtle" onClick={() => void ownNominations.refetch()}>Retry</Button></Alert>
            : editId && !revisionSource ? null : nominationType === 'team' && user ? (
            <TeamNominationForm key={`${user.id}:${uploadForm.hackathonId}:${editId ?? 'new'}`}
              user={user} hackathonId={uploadForm.hackathonId} category={uploadForm.category}
              onCategoryChange={changeNominationCategory}
              canSubmit={canNominate} revisionSource={revisionSource}
              restoredDraft={teamRestore?.scope === draftScopeKey && teamRestore?.generation === draftGeneration ? teamRestore?.data : null}
              draftGeneration={draftGeneration ?? null}
              onDraftRestored={() => setTeamRestore(null)} onDraftSaved={recordSavedDraft}
              onSubmitted={markNominationSubmitted} />
          ) : (
            <Card className="dp-form-shell" p={{ base: 'lg', md: 38 }}>
              <Stack gap={0} id="nomination-form">
                  <div className="dp-fieldset" translate="no" style={{ borderTop: 0, paddingTop: 0 }}>
                    <Grid gutter="md">
                      <Grid.Col span={{ base: 12, sm: 6 }}>
                        <div className="dp-form-intro">
                          <Title order={3}>{selectedNominationTrack.label}</Title>
                        </div>
                        <TextInput
                          label="Outlook Name"
                          value={user?.email ?? ''}
                          readOnly
                          required
                        />
                        <Input.Label id="personal-photo-label" htmlFor="personal-photo" required mt="xs">
                          <strong>Personal Photo</strong><span style={{ fontWeight: 400 }}>(JPG, PNG or WebP; up to 50 MB per photo)</span>
                        </Input.Label>
                        {editingNomination?.projectAttachments?.some((item) => item.type === 'screenshot') && <Text size="sm">Your submitted photo is retained unless you upload a replacement.</Text>}
                      </Grid.Col>
                      <Grid.Col span={{ base: 12, sm: 6 }} pr={{ base: 'md', sm: 80 }} style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'flex-start' }}>
                        <FileInput
                          id="personal-photo"
                          aria-labelledby="personal-photo-label"
                          w={150}
                          styles={{
                            input: { height: 192, padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
                            section: { top: 4, bottom: 'auto', height: 28 },
                          }}
                          placeholder={
                            <Stack gap={8} align="center" px="xs" style={{ whiteSpace: 'normal', textAlign: 'center', color: '#fff' }}>
                              <IconPhoto size={28} />
                              <Text size="xs">温馨提示：可以上传个人照片</Text>
                              <Text size="xs">建议比例 3:4，上传后可裁剪</Text>
                            </Stack>
                          }
                          valueComponent={() => photoPreview ? (
                            <Image src={photoPreview} alt={language === 'zh' ? '个人照片预览' : 'Personal photo preview'}
                              w="100%" h={190} fit="contain" radius="sm" />
                          ) : <Text size="sm" p="xs" lineClamp={3}>{projectImage?.name}</Text>}
                          required
                          accept={PHOTO_ACCEPT}
                          error={photoError ? (language === 'zh' ? (projectImage?.size === 0 ? '照片为空，请重新选择。' : projectImage && projectImage.size > MAX_UPLOAD_BYTES ? '照片超过 50 MB，请选择较小的图片。' : '请选择 JPG、PNG 或 WebP 格式的照片。') : photoError) : null}
                          value={projectImage}
                          onChange={(file) => {
                            if (!file || validatePersonalPhoto(file)) setProjectImage(file)
                            else {
                              setProjectImage((current) => validatePersonalPhoto(current) ? null : current)
                              setPhotoToCrop(file)
                            }
                          }}
                          clearable
                        />
                      </Grid.Col>
                      <Grid.Col span={12}>
                        <Select
                          label="Award Category"
                          renderOption={({ option }) => <span translate="no">{option.label}</span>}
                          data={nominationTracks.map((track) => ({ value: track.value, label: track.label }))}
                          value={uploadForm.category}
                          allowDeselect={false}
                          disabled={uploading || savingDraft}
                          onChange={(value) => {
                            if (value) changeNominationCategory(value)
                          }}
                        />
                      </Grid.Col>
                    </Grid>
                  </div>

                  {([0, 1, 2] as const).map((index) => {
                    const field = individualAnswerFields[index]
                    return <div className="dp-fieldset" translate="no" key={field}>
                      <div className="dp-nomination-question">
                        <div style={{ minWidth: 0 }}>
                          <NominationAnswerEditor
                            label={<><span className="dp-question-number" aria-hidden="true">0{index + 1}</span><span>{nominationHeadings[index]}</span></>}
                            maxLength={[1200, 2400, 2000][index]} placeholder="中英文输入都可" disabled={uploading}
                            value={uploadForm[field]} format={uploadForm.formats?.[index]}
                            onChange={(value, format) => setUploadForm((current) => ({
                              ...current, [field]: value, formats: { ...current.formats, [index]: format },
                            }))}
                          />
                        </div>
                      </div>
                    </div>
                  })}

                  <div className="dp-fieldset" translate="no">
                    <div className="dp-nomination-question">
                      <div style={{ minWidth: 0 }}>
                        <TextInput
                          label={<><span className="dp-question-number" aria-hidden="true">04</span><span>Tags You Want to Add (Up to 5 Tags, separated by 、 , ， ; ；)</span></>}
                          error={tooManyTags ? tagHint : undefined}
                          placeholder="中英文输入都可"
                          classNames={{ input: 'dp-bilingual-input' }}
                          value={uploadForm.technologies}
                          onChange={(event) => setUploadForm((current) => ({ ...current, technologies: event.target.value }))}
                        />
                        <Text size="xs" c={tooManyTags ? 'red' : 'dimmed'} mt={6} aria-live="polite">{nominationTags.length} / 5</Text>
                        <Group gap={6} mt="xs" className="dp-nomination-tags">
                          {nominationTags.map((tag) => <Badge key={tag} size="sm" variant="light" title={tag}>{tag}</Badge>)}
                        </Group>
                      </div>
                    </div>
                  </div>

                  <div className="dp-fieldset" translate="no">
                    <FileInput label="Attachment" description="Optional PDF; up to 10 MB. Open the preview when needed." accept="application/pdf,.pdf"
                      clearable value={individualDocument} error={documentError} disabled={uploading} onChange={setIndividualDocument} />
                    {individualDocument && !documentError && <LocalNominationAttachment file={individualDocument} />}
                    {!individualDocument && editingNomination?.projectAttachments?.filter((item) => item.type === 'document').map((item) => <NominationEvidence key={item.storageKey ?? item.url} attachment={item} />)}
                  </div>
                  <Group justify="flex-end" align="center" pt="lg">
                    <Button className="dp-primary-button" loading={savingDraft} disabled={uploading || !individualDraftKey || draftGeneration === undefined}
                      onClick={() => void saveIndividualDraft()}>Save Draft</Button>
                    <Button
                      className="dp-primary-button"
                      rightSection={<IconArrowRight size={17} />}
                      onClick={() => void handleProjectUpload()}
                      loading={uploading}
                      disabled={!canNominate || tooManyTags || Boolean(photoError || documentError) || Boolean(editId && revisionSource?.id !== editId)}
                    >
                      {editingNomination ? 'Resubmit nomination' : 'Submit nomination'}
                    </Button>
                  </Group>
                </Stack>
            </Card>
          )}
        </section>
      </Container>
    )
  }

  return (
    <Container size={1240} pt={{ base: 'sm', md: 'lg' }} className="dp-page dp-voting-page">
      <Stack gap="lg">
        {loadError && <Alert color="red" title="Unable to Load Nominations"><Button variant="subtle" onClick={() => void loadProjects()}>Retry</Button></Alert>}
        {votingPage && hackathons.length > 0 && (hackathons.length > 1 || !activeAward) && <NativeSelect
          label={language === 'zh' ? '投票活动' : 'Voting award'}
          value={activeAward?.id ?? ''} maw={480}
          onChange={event => {
            const awardId = event.currentTarget.value
            setSearchParams(current => {
              const next = new URLSearchParams(current)
              next.set('awardId', awardId)
              next.delete('nominee')
              return next
            })
          }}>
          {!activeAward && <option value="" disabled>{language === 'zh' ? '选择活动' : 'Choose an award'}</option>}
          {hackathons.map(award => <option key={award.id} value={award.id}>{award.title}</option>)}
        </NativeSelect>}
        {votingPage && !loading && !loadError && !voteRules && <Alert color="yellow">
          {requestedAwardId ? (language === 'zh' ? '当前活动的投票配置不可用。' : 'Voting settings for this award are unavailable.')
            : (language === 'zh' ? 'Digital Pioneer Award 尚未绑定投票活动。' : 'Digital Pioneer Award has no linked voting campaign.')}
        </Alert>}
        <div className="dp-selection-header">
          <div className="dp-category-heading">
            <div>
              <h1 className="dp-section-title dp-selection-title">{canManageNominees ? (language === 'zh' ? '提名管理' : 'Manage Nominees') : <>Meet This Year&apos;s Nominees</>}</h1>
            </div>
            {!canManageNominees && <NominationTypeSwitch label="Voting nomination type" value={votingType}
              onChange={(type) => { setVotingType(type); setFilters((current) => ({ ...current, department: '' })) }} />}
          </div>
        </div>

        {!canManageNominees && voteRules && <section className="dp-voting-rules" aria-label="Voting rules" lang="en" translate="no">
          <Text fw={700}>{votingType === 'team' ? 'Team Awards — Voting Rules' : 'Individual Awards — Voting Rules'}</Text>
          <ol style={{ paddingLeft: 22 }}>
            <li>{votingLimitText(voteRules, votingType, 'en')}</li>
            <li>You can click &quot;Vote&quot; to submit or &quot;Submitted&quot; to withdraw a vote if you’d like to change your selection.</li>
          </ol>
          <div lang="zh-CN">
            <Text fw={700}>{votingType === 'team' ? '团队奖项投票规则' : '个人奖项投票规则'}</Text>
            <ol style={{ paddingLeft: 22 }}>
              <li>{votingLimitText(voteRules, votingType, 'zh')}</li>
              <li>点击「Vote」即可投票。如需调整选择，可点击「Submitted」撤回该票。</li>
            </ol>
          </div>
        </section>}

        <NominationFilters filters={filters} onChange={setFilters} nominations={typeProjects} departments={departments} />
        {canManageNominees && <Stack gap="sm">
          <Group justify="space-between">
            <Checkbox
              label={language === 'zh' ? `全选当前结果（${filteredProjects.length}）` : `Select all results (${filteredProjects.length})`}
              styles={{ label: { color: '#d9e1ec' } }}
              checked={filteredProjects.length > 0 && filteredProjects.every((project) => selectedIds.has(project.id))}
              indeterminate={filteredProjects.some((project) => selectedIds.has(project.id)) && !filteredProjects.every((project) => selectedIds.has(project.id))}
              disabled={loading || loadError || deleting || !filteredProjects.length}
              onChange={(event) => {
                const checked = event.currentTarget.checked
                setSelectedIds((current) => {
                  const next = new Set(current)
                  filteredProjects.forEach((project) => { if (checked) next.add(project.id); else next.delete(project.id) })
                  return next
                })
              }}
            />
            <Group gap="sm">
              <Button className="dp-nomination-delete" color="red" variant="outline" disabled={!canDelete || loading || loadError || deleting || !selectedIds.size}
                onClick={() => requestDeletion(projects.filter((project) => selectedIds.has(project.id)))}>
                {language === 'zh' ? `删除选中（${selectedIds.size}）` : `Delete selected (${selectedIds.size})`}
              </Button>
              <Button className="dp-nomination-delete" color="red" leftSection={<IconTrash size={16} />} disabled={!canDelete || loading || deleting}
                onClick={() => requestDeletion('all')}>
                {language === 'zh' ? `一键删除全部（${projects.length}）` : `Delete all (${projects.length})`}
              </Button>
            </Group>
          </Group>
          {deleteSuccess && <Text c="#d9e1ec" role="status">{deleteSuccess}</Text>}
        </Stack>}

        <SimpleGrid className="dp-project-grid" cols={{ base: 1, sm: 2 }} spacing="md">
          {loading ? (
            Array.from({ length: 6 }).map((_, i) => (
              <Card key={i} className="dp-project-card" h={330} p="lg">
                <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Text c="dimmed">Loading nominations…</Text>
                </div>
              </Card>
            ))
          ) : filteredProjects.length > 0 ? (
            filteredProjects.map((project) => (
              <Card
                key={project.id}
                id={`nominee-card-${project.id}`}
                tabIndex={-1}
                className="dp-project-card"
                data-voted={project.user_vote ? 'true' : undefined}
                p={0}
              >
                <div className="dp-candidate-layout">
                  <div className="dp-card-visual">
                    {project.photos?.length || project.images[0] ? (
                      <NomineePhoto project={project} />
                    ) : (
                      <div className="dp-nominee-placeholder">
                        <IconUser size={24} />
                        <Text c="dimmed" size="sm">Nominee photo</Text>
                      </div>
                    )}
                    {project.user_vote ? (
                      <div className="dp-vote-stamp" role="status">
                        <IconThumbUpFilled size={14} />
                        <span>Voted</span>
                      </div>
                    ) : null}
                    <Button className="dp-candidate-details-link" size="compact-sm" variant="subtle" onClick={() => openProjectModal(project)}>
                      View details
                    </Button>
                  </div>

                  <div className="dp-candidate-info">
                  <div className="dp-candidate-scroll" tabIndex={0} role="region" aria-label={language === 'zh' ? `${project.nominee_name} 的报名信息` : `Nomination information for ${project.nominee_name}`}>
                  {canManageNominees && <Checkbox mb="sm" checked={selectedIds.has(project.id)} disabled={deleting}
                    styles={{ label: { color: 'inherit' } }}
                    label={language === 'zh' ? `选择 ${project.title}` : `Select ${project.title}`}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked
                      setSelectedIds((current) => {
                        const next = new Set(current)
                        if (checked) next.add(project.id); else next.delete(project.id)
                        return next
                      })
                    }} />}
                  <Title order={3} translate="no">{project.title}</Title>
                  {canManageNominees && <Badge variant="light" mt="xs">{language === 'zh'
                    ? (project.approvalStatus ? nominationStateZh[project.approvalStatus] : '已提交')
                    : nominationState(project)}</Badge>}
                  <Text className="dp-candidate-summary-title" fw={700} mt="md">Summary</Text>
                  <Text size="sm" className="dp-candidate-description" tabIndex={0} role="region" aria-label={`${project.nominee_name} Summary`}>{nominationSummary(project.description)}</Text>

                  <Group gap={6} className="dp-nomination-tags" translate="no">
                    {project.technologies.map((tech) => (
                      <Badge key={tech} size="sm" variant="light" title={tech}>
                        {tech}
                      </Badge>
                    ))}
                  </Group>

                  </div>
                  {!canManageNominees && <NominationTrackBadge project={project} language={language} />}
                  <Group className="dp-candidate-actions" justify="space-between" align="center" wrap="wrap">
                    <Group gap={6}>
                      {project.github_url && (
                        <ActionIcon
                          component="a"
                          href={project.github_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          variant="light"
                          size="sm"
                          aria-label="Open evidence"
                        >
                          <IconBrandGithub size={14} />
                        </ActionIcon>
                      )}
                      {project.demo_url && (
                        <ActionIcon
                          component="a"
                          href={project.demo_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          variant="light"
                          size="sm"
                          aria-label="Open additional evidence"
                        >
                          <IconWorldWww size={14} />
                        </ActionIcon>
                      )}
                    </Group>
                    {canManageNominees ? <Button className="dp-nomination-delete" color="red" leftSection={<IconTrash size={16} />} disabled={!canDelete || deleting || loading || loadError}
                      aria-label={language === 'zh' ? `删除 ${project.title}` : `Delete ${project.title}`}
                      onClick={() => requestDeletion([project])}>
                      {language === 'zh' ? '删除' : 'Delete'}
                    </Button> : <Button
                      className="dp-vote-button"
                      disabled={submitting || deletingRecord}
                      data-voted={project.user_vote ? 'true' : 'false'}
                      variant={project.user_vote ? 'filled' : 'default'}
                      leftSection={project.user_vote ? <IconThumbUpFilled size={16} /> : <IconThumbUp size={16} />}
                      aria-label={project.user_vote ? `Submitted, ${project.votes} votes` : `Vote, ${project.votes} votes`}
                      aria-pressed={Boolean(project.user_vote)}
                      title={project.user_vote ? 'Click to cancel your vote' : 'Click to submit your vote'}
                      onClick={(event) => {
                        event.stopPropagation()
                        void handleVote(project.id)
                      }}
                    >
                      {project.user_vote ? 'Submitted' : 'Vote'} ({project.votes})
                    </Button>}
                  </Group>
                  </div>
                </div>
              </Card>
            ))
          ) : (
            <div style={{ gridColumn: '1 / -1' }}>
              <Center py="xl">
                <Stack align="center">
                  <ThemeIcon size={60} variant="light" color="gray">
                    <IconTrophy size={30} />
                  </ThemeIcon>
                  <Text c="dimmed">No nominations match these filters.</Text>
                  <Button leftSection={<IconUpload size={16} />} onClick={() => navigate('/nominate')}>
                    New nomination
                  </Button>
                </Stack>
              </Center>
            </div>
          )}
        </SimpleGrid>

        {!canManageNominees && <VoteCart opened={cartOpened} onChange={setCartOpened} count={currentTypeVoteCount}
          total={submittedProjects.length} locale={language} triggerLabel={language === 'zh' ? '我的点赞' : undefined}>
            <Text size="sm">Each successful click is saved immediately. All your submitted Individual and Team votes appear here.</Text>
            {!user ? <Text>Sign in to view your votes.</Text>
              : loading ? <Text role="status">Loading voting records…</Text>
              : loadError ? <Alert color="red">Unable to load voting records.</Alert>
              : submittedProjects.length === 0 ? <Text>No submitted votes yet.</Text>
              : submittedProjects.map((project) => <VoteCartItem key={project.id} title={project.title}
                  metadata={(project.nomination_type === 'team' ? 'Team' : 'Individual') + ' · ' + project.category}
                  avatar={<NomineeAvatar project={project} size={56} />} locateLabel={`Locate ${project.title}`}
                  onLocate={() => locateVotedProject(project)}>
                  <Button variant="subtle" size="xs" onClick={() => openProjectModal(project)}>View details</Button>
                  <Button variant="light" color="red" c="#ffb1b1" size="xs" leftSection={<IconTrash size={15} />}
                    disabled={submitting || deletingRecord} aria-label={`Delete voting record for ${project.title}`}
                    onClick={() => { setRecordError(null); setRecordToDelete(project) }}>Delete</Button>
              </VoteCartItem>)}
        </VoteCart>}
        <Modal opened={Boolean(voteError)} onClose={() => setVoteError(null)} title="Vote Not Submitted" centered zIndex={400}>
          <Stack><Alert color="red" role="alert">{voteError}</Alert><Button onClick={() => setVoteError(null)}>OK</Button></Stack>
        </Modal>

        <Modal opened={recordsOpened} zIndex={310} onClose={closeVotingRecords} title="My Voting Records" size="lg" centered>
          <Stack>
            {!user ? <Text>Sign in to view your voting records.</Text>
              : loading ? <Text role="status">Loading voting records…</Text>
              : loadError ? <Alert color="red" title="Unable to Load Voting Records">
                <Button variant="subtle" onClick={() => void loadProjects()}>Retry</Button>
              </Alert>
              : <>
                <Text role="status">Your submitted votes are saved to the database. You can view them here anytime from your account menu.</Text>
                <Text size="sm" c="dimmed">To change a submitted vote, delete its record, then click Vote on your new selection.</Text>
                {submittedProjects.length === 0 ? <Text>No submitted votes yet.</Text> : submittedProjects.map((project) => (
                  <Card key={project.id} withBorder>
                    <Group justify="space-between" wrap="nowrap" mb="sm">
                      <NomineeAvatar project={project} size={48} />
                      <Button color="red" variant="light" size="xs" leftSection={<IconTrash size={14} />}
                        aria-label={`Delete voting record for ${project.title}`} disabled={deletingRecord || submitting}
                        onClick={() => { setRecordError(null); setRecordToDelete(project) }}>Delete</Button>
                    </Group>
                    <Stack gap={4} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                      <Text fw={700} translate="no">{project.title}</Text>
                      {project.nominee_name !== project.title && <Text size="sm" translate="no">{project.nominee_name}</Text>}
                      <Text size="sm">{hackathons.find((award) => award.id === project.hackathon_id)?.title}</Text>
                      <Text size="sm">{DIGITAL_PIONEER_TRACKS.find((track) => track.value === project.category)?.label ?? project.category}</Text>
                      <Text size="sm">Department: <span translate="no">{project.nominee_org_code || '—'}</span></Text>
                      <Button variant="subtle" size="xs" onClick={() => { closeVotingRecords(); openProjectModal(project) }}>View details</Button>
                    </Stack>
                  </Card>
                ))}
              </>}
            <Button variant="light" onClick={closeVotingRecords}>Back to nominees</Button>
          </Stack>
        </Modal>

        <Modal opened={recordToDelete !== null} onClose={() => { if (!deletingRecord) setRecordToDelete(null) }}
          title="Delete Voting Record?" centered zIndex={310} closeOnClickOutside={!deletingRecord}
          closeOnEscape={!deletingRecord} withCloseButton={!deletingRecord}>
          <Stack>
            <Text>Delete your submitted vote for <span translate="no">{recordToDelete?.title}</span>? This action cannot be undone.</Text>
            <Text size="sm" c="dimmed">You can select a nominee and submit a new vote after deleting this record.</Text>
            {recordError && <Alert color="red" role="alert">{recordError}</Alert>}
            <Group justify="flex-end">
              <Button variant="default" disabled={deletingRecord} onClick={() => setRecordToDelete(null)}>Cancel</Button>
              <Button color="red" loading={deletingRecord} onClick={() => void deleteVotingRecord()}>Delete permanently</Button>
            </Group>
          </Stack>
        </Modal>

        <Modal
          opened={canDelete && pendingDeletion !== null}
          onClose={() => { if (!deleting) setPendingDeletion(null) }}
          title={language === 'zh' ? '确认删除提名' : 'Confirm Nomination Deletion'}
          centered
          closeOnClickOutside={false}
          closeOnEscape={!deleting}
          withCloseButton={!deleting}
          classNames={{ content: 'dp-candidate-modal', header: 'dp-candidate-modal-header' }}
        >
          <Stack>
            <Text>{pendingDeletion === 'all'
              ? (language === 'zh' ? '永久删除所有活动中各状态的提名、关联的投票、评论和评分，并清除所有已保存的草稿。此操作无法撤销。'
                : 'Permanently delete every nomination in every award, including pending and rejected nominations, their votes, comments and scores, and all saved drafts? This cannot be undone.')
              : (language === 'zh'
                ? `即将永久删除 ${pendingDeletion?.length ?? 0} 条提名及其关联的投票、评论和评分，无法撤销。`
                : `Permanently delete ${pendingDeletion?.length ?? 0} nomination(s) and their votes, comments and scores? This cannot be undone.`)}</Text>
            <Stack gap="xs" mah={200} style={{ overflowY: 'auto' }}>
              {Array.isArray(pendingDeletion) && pendingDeletion.map((project) => <Text key={project.id} size="sm" translate="no" style={{ overflowWrap: 'anywhere' }}>{project.title} · {project.category}</Text>)}
            </Stack>
            {deleteError && <Text c="red.3" role="alert">{deleteError}</Text>}
            <Group justify="flex-end">
              <Button variant="default" disabled={deleting} onClick={() => setPendingDeletion(null)}>{language === 'zh' ? '取消' : 'Cancel'}</Button>
              <Button color="red" loading={deleting} onClick={() => void confirmDeletion()}>{language === 'zh' ? '确认删除' : 'Confirm delete'}</Button>
            </Group>
          </Stack>
        </Modal>

        {/* Project Detail Modal */}
        <Modal
          opened={modalOpened}
          onClose={() => setModalOpened(false)}
          title={selectedProject?.title}
          size="min(1200px, calc(100vw - 32px))"
          centered
          classNames={{ content: 'dp-detail-modal', header: 'dp-detail-modal-header', body: 'dp-detail-modal-body' }}
        >
        {selectedProject && (
          <div className="dp-detail-layout">
            <Stack gap="md" className="dp-detail-sidebar">
              {selectedPhoto ? (
                <Image
                  src={selectedPhoto}
                  alt={`${selectedProject.nominee_name} nomination`}
                  className="dp-candidate-detail-photo"
                  decoding="async"
                  radius="md"
                  fit="contain"
                />
              ) : (
                <div className="dp-detail-photo-placeholder" style={{ backgroundColor: '#123457', borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Text c="dimmed">Nominee photo</Text>
                </div>
              )}

              <Badge variant="light" w="fit-content">{selectedProject.category}</Badge>

              <div>
                <Title order={5} mb="sm">Nominee</Title>
                <Group>
                  {([{ id: selectedProject.id, name: selectedProject.nominee_name, role: undefined }]).map((member) => (
                    <Group key={member.id} gap="xs">
                      <Avatar size="sm" />
                      <div>
                        <Text size="sm" fw={500} translate="no">{member.name}</Text>
                        <Text size="sm" c="dimmed"><span>Org. Code</span>: <span translate="no">{selectedProject.nominee_org_code || '—'}</span></Text>
                        {member.role && <Text size="sm" c="dimmed">{member.role}</Text>}
                      </div>
                    </Group>
                  ))}
                </Group>
              </div>

              {!!selectedProject.coreTeamMembers?.length && <div>
                <Title order={5} mb="xs">{coreTeamMembersLabel}</Title>
                <List size="sm" spacing={4} withPadding aria-label={coreTeamMembersLabel}>
                  {selectedProject.coreTeamMembers.map((name) => <List.Item key={name} translate="no">{name}</List.Item>)}
                </List>
              </div>}

              {selectedProject.nomination_type !== 'team' && <div>
                <Title order={5} mb="sm">Tags</Title>
                <Group>
                  {selectedProject.technologies.map((tech) => (
                    <Badge key={tech} variant="light">
                      {tech}
                    </Badge>
                  ))}
                </Group>
              </div>}

              {/* Links */}
              <Group>
                {selectedProject.github_url && (
                  <Button
                    component="a"
                    href={selectedProject.github_url}
                    target="_blank"
                    leftSection={<IconBrandGithub size={16} />}
                    variant="light"
                  >
                    View Evidence
                  </Button>
                )}
                {selectedProject.demo_url && (
                  <Button
                    component="a"
                    href={selectedProject.demo_url}
                    target="_blank"
                    leftSection={<IconExternalLink size={16} />}
                    variant="light"
                  >
                    Additional evidence
                  </Button>
                )}
                {canOpenScoring && (!checkOwnScoring || eligibleScoringIds?.includes(selectedProject.id)) && (
                  <Button
                    leftSection={<IconGavel size={16} />}
                    variant="light"
                    color="grape"
                    onClick={() => navigate(`/hackathons/${selectedProject.hackathon_id}/judge`)}
                  >
                    Committee scoring
                  </Button>
                )}
              </Group>

              {/* Vote Button */}
              <Button
                fullWidth
                disabled={submitting || deletingRecord || loading}
                leftSection={selectedProject.user_vote ? <IconThumbUpFilled size={16} /> : <IconThumbUp size={16} />}
                variant={selectedProject.user_vote ? 'filled' : 'light'}
                color="red"
                onClick={() => handleVote(selectedProject.id)}
              >
                {selectedProject.user_vote ? 'Cancel vote' : 'Vote'} ({selectedProject.votes})
              </Button>
            </Stack>
            {/* Description */}
            <div className="dp-candidate-detail-sections">
              {selectedProject.formattedAnswers ? <NominationAnswerDetails answers={selectedProject.formattedAnswers} team={selectedProject.nomination_type === 'team'} />
                : parseNominationDescription(selectedProject.description, selectedProject.nomination_type).map((section, index) => (
                <section className="dp-candidate-detail-section" key={index}>
                  {section.heading && <Title order={3} className="dp-candidate-detail-heading">{section.heading}</Title>}
                  {section.body.split(/\n\s*\n/).map((paragraph, paragraphIndex) => (
                    <Text className="dp-candidate-detail-paragraph" key={paragraphIndex}>{paragraph}</Text>
                  ))}
                </section>
              ))}
              {selectedProject.documents?.map((item) => <NominationEvidence key={item.storageKey ?? item.url} attachment={item} />)}
            </div>
          </div>
        )}
      </Modal>

      </Stack>
    </Container>
  )
}

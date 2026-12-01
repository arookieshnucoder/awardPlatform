import { useState, type ReactNode } from 'react'
import { Modal } from '@mantine/core'
import { useIntersection } from '@mantine/hooks'
import { IconCheck, IconEye, IconUser, IconUsers } from '@tabler/icons-react'
import { skipToken, useQuery } from '@tanstack/react-query'
import { awardWorkflow, workflowKey, type Candidate } from '../../services/configuredAwardWorkflow'
import { text } from './awardPresentation'
import { kindLabel } from './registrationRules'
import { Materials, Failure } from './WorkflowCommon'
import type { WorkflowProps } from './workflowStage'

function useCandidateDetail({ event, userId }: WorkflowProps, id: string | undefined, enabled: boolean) {
  return useQuery({ queryKey: [...workflowKey(userId, event.slug), 'detail', id],
    queryFn: id ? () => awardWorkflow.detail(event.slug, id) : skipToken, enabled, staleTime: 60_000 })
}

export function AwardCandidateCard({ candidate, children, onView, ...props }: WorkflowProps & {
  candidate: Candidate; children: ReactNode; onView: (candidate: Candidate) => void
}) {
  const { event, userId, locale } = props
  const { id, title, nominationType, trackId, department, voted } = candidate
  const zh = locale === 'zh'
  const track = text(event.definition.tracks.find(item => item.id === trackId)?.name, locale) || trackId
  const fields = event.definition.forms[nominationType] ?? []
  const { ref, entry } = useIntersection<HTMLElement>({ rootMargin: '80px' })
  const [failedPhoto, setFailedPhoto] = useState('')
  const preview = !!entry?.isIntersecting && fields.some(field => field.type === 'image' || field.type === 'richText')
  const key = workflowKey(userId, event.slug)
  const detail = useCandidateDetail(props, id, preview)
  const answers = detail.data?.answers
  const firstAnswer = (type: 'richText' | 'image') => {
    for (const field of fields) {
      const value = answers?.[field.key]
      if (field.type === type && typeof value === 'string' && value.trim()) return value
    }
  }
  const summary = firstAnswer('richText')
  const photoId = firstAnswer('image')
  const photo = useQuery({ queryKey: [...key, 'file', photoId], queryFn: () => awardWorkflow.fileUrl(event.slug, photoId!),
    enabled: !!photoId && preview, staleTime: 240_000, gcTime: 0, retry: false })
  const photoUrl = photo.data?.url
  const KindIcon = nominationType === 'team' ? IconUsers : IconUser

  return <article ref={typeof IntersectionObserver === 'function' ? ref : undefined}
    className="workflow-card vote-candidate" data-kind={nominationType} data-voted={voted}>
    <div className="candidate-overview">
      <div className="candidate-portrait" aria-hidden="true">
        {photoUrl && photoUrl !== failedPhoto
          ? <img src={photoUrl} alt="" loading="lazy" onError={() => setFailedPhoto(photoUrl)} />
          : <KindIcon size={32} stroke={1.5} />}
      </div>
      <header>
        <span className="candidate-track">{track}</span>
        <h3>{title}</h3>
        <p className="candidate-meta">{kindLabel(nominationType, locale)}{department && ' · ' + department}</p>
      </header>
    </div>
    {summary && <p className="candidate-summary">{summary}</p>}
    <button type="button" className="candidate-view" aria-haspopup="dialog" onClick={() => onView(candidate)}>
      <IconEye size={17} aria-hidden />{zh ? '查看详情' : 'View details'}
    </button>
    <div className="candidate-ballot">
      {voted && <span className="candidate-voted"><IconCheck size={15} aria-hidden />{zh ? '已投票' : 'Voted'}</span>}
      {children}
    </div>
  </article>
}

export function CandidateDetailsDialog({ candidate, onClose, ...props }: WorkflowProps & {
  candidate: Candidate | null; onClose: () => void
}) {
  const { locale } = props
  const detail = useCandidateDetail(props, candidate?.id, !!candidate)
  return <Modal opened={!!candidate} onClose={onClose} title={candidate?.title} centered withinPortal={false}
    size="min(56rem, calc(100vw - 2rem))" classNames={{ inner: 'candidate-dialog-inner', content: 'candidate-dialog' }}
    closeButtonProps={{ 'aria-label': locale === 'zh' ? '关闭详情' : 'Close details' }}>
    {candidate && (detail.error ? <Failure error={detail.error} locale={locale} retry={() => void detail.refetch()} />
      : detail.data ? <Materials {...props} row={detail.data} /> : <p role="status">{locale === 'zh' ? '正在加载提名材料…' : 'Loading nomination details…'}</p>)}
  </Modal>
}

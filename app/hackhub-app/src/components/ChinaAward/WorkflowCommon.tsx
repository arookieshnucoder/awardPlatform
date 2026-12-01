import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { ApiError } from '../../lib/apiClient'
import type { Locale } from '../../services/awardDirectoryService'
import { awardWorkflow, workflowKey, type EventNomination } from '../../services/configuredAwardWorkflow'
import { useStageNotice, type WorkflowProps } from './workflowStage'

export function Failure({ error, retry, locale }: { error: Error | null; retry?: () => void; locale: Locale }) {
  useStageNotice(error instanceof ApiError && error.title === 'Award stage unavailable' ? error.message : null)
  return error && <div className="form-error" role="alert">{error.message}
    {retry && <> <button type="button" className="textlink" onClick={retry}>{locale === 'zh' ? '重试' : 'Retry'}</button></>}
  </div>
}

function FileLink({ id, name, event, userId, locale }: WorkflowProps & { id: string; name: string }) {
  const [requested, setRequested] = useState(false)
  const file = useQuery({ queryKey: [...workflowKey(userId, event.slug), 'file', id],
    queryFn: () => awardWorkflow.fileUrl(event.slug, id), enabled: requested, retry: false, staleTime: 0, gcTime: 0 })
  return <>{file.data && !file.error && requested
    ? <><a className="textlink" href={file.data.url} target="_blank" rel="noreferrer">{name} ↗</a>
      {' '}<button type="button" className="quiet" disabled={file.isFetching} onClick={() => void file.refetch()}>{locale === 'zh' ? '更新链接' : 'Refresh link'}</button></>
    : <button className="textlink" type="button" disabled={file.isFetching} onClick={() => setRequested(true)}>
      {file.isFetching ? '…' : (locale === 'zh' ? '获取附件链接' : 'Get attachment link')} · {name}</button>}
    <Failure error={file.error} locale={locale} retry={() => void file.refetch()} /></>
}

export function Materials({ row, ...props }: WorkflowProps & { row: Pick<EventNomination, 'nominationType' | 'answers' | 'memberNames' | 'fileNames'> }) {
  const fields = props.event.definition.forms[row.nominationType] ?? []
  return <dl className="workflow-answers">{fields.map(field => {
    const value = row.answers[field.key]
    if (!value || !value.length) return null
    return <div key={field.key}><dt>{field.label}</dt><dd>{Array.isArray(value)
      ? value.map(id => row.memberNames?.[id] ?? id).join(', ')
      : field.type === 'attachment' || field.type === 'image'
        ? <FileLink {...props} id={value} name={row.fileNames?.[value] ?? field.label} />
        : value}</dd></div>
  })}</dl>
}

export function CandidateMaterials({ id, ...props }: WorkflowProps & { id: string }) {
  const [open, setOpen] = useState(false)
  const { event, locale, userId } = props
  const detail = useQuery({ queryKey: [...workflowKey(userId, event.slug), 'detail', id], queryFn: () => awardWorkflow.detail(event.slug, id), enabled: open })
  return <details onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>{locale === 'zh' ? '提名材料' : 'Nomination details'}</summary>
    {open && (detail.error ? <Failure error={detail.error} locale={locale} retry={() => void detail.refetch()} />
      : detail.data ? <Materials {...props} row={detail.data} /> : <p role="status">…</p>)}
  </details>
}

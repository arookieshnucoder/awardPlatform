import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { ApiError } from '../../lib/apiClient'
import type { Locale } from '../../services/awardDirectoryService'
import { awardWorkflow, workflowKey, type EventNomination } from '../../services/configuredAwardWorkflow'
import { PdfAttachmentPreview } from '../PdfAttachmentPreview'
import { useStageNotice, type WorkflowProps } from './workflowStage'

export function Failure({ error, retry, locale }: { error: Error | null; retry?: () => void; locale: Locale }) {
  useStageNotice(error instanceof ApiError && error.title === 'Award stage unavailable' ? error.message : null)
  return error && <div className="form-error" role="alert">{error.message}
    {retry && <> <button type="button" className="textlink" onClick={retry}>{locale === 'zh' ? '重试' : 'Retry'}</button></>}
  </div>
}

export function UploadedNominationFile({ id, name, image, autoPreview, event, userId, locale }: WorkflowProps & {
  id: string; name: string; image: boolean; autoPreview?: boolean
}) {
  const [open, setOpen] = useState(!!autoPreview && image)
  const zh = locale === 'zh'
  const pdf = !image && /\.pdf$/i.test(name)
  const preview = image || pdf
  const file = useQuery({ queryKey: [...workflowKey(userId, event.slug), 'file', id],
    queryFn: () => awardWorkflow.fileUrl(event.slug, id), enabled: open, retry: false, staleTime: 0, gcTime: 0,
    refetchInterval: open ? 4 * 60 * 1000 : false })
  return <div className="workflow-attachment">
    <span>{name}</span>{' '}
    <button className="textlink" type="button" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      {open ? (zh ? '收起附件' : 'Hide attachment')
        : preview ? (zh ? '预览附件' : 'Preview attachment') : (zh ? '打开附件' : 'Open attachment')}
    </button>
    {open && <>
      {file.isPending && <span role="status">{zh ? '正在加载…' : 'Loading…'}</span>}
      <Failure error={file.error} locale={locale} retry={() => void file.refetch()} />
      {file.data && !file.error && <>
        {' '}<a className="textlink" href={file.data.url} download={name}>{zh ? '下载' : 'Download'} {name}</a>
        {image && <img className="workflow-file-image" src={file.data.url} alt={name} />}
        {pdf && <PdfAttachmentPreview title={zh ? `PDF 预览：${name}` : `PDF preview: ${name}`} url={file.data.url} />}
      </>}
    </>}
  </div>
}

export function Materials({ row, autoPreview, showEmpty, ...props }: WorkflowProps & {
  row: Pick<EventNomination, 'nominationType' | 'answers' | 'memberNames' | 'fileNames'>; autoPreview?: boolean; showEmpty?: boolean
}) {
  const fields = props.event.definition.forms[row.nominationType] ?? []
  return <dl className="workflow-answers">{fields.map(field => {
    const value = row.answers[field.key]
    if (!value || !value.length) return showEmpty ? <div key={field.key}><dt>{field.label}</dt><dd>—</dd></div> : null
    return <div key={field.key}><dt>{field.label}</dt><dd>{Array.isArray(value)
      ? value.map(id => row.memberNames?.[id] ?? id).join(', ')
      : field.type === 'attachment' || field.type === 'image'
        ? <UploadedNominationFile key={value} {...props} id={value} name={row.fileNames?.[value] ?? field.label}
          image={field.type === 'image'} autoPreview={autoPreview} />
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

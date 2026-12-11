import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Badge, Button, Checkbox } from '@mantine/core'
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { awardWorkflow, workflowKey, type BatchDecision, type EventNomination, type NominationStatus, type WorkflowAccess } from '../../services/configuredAwardWorkflow'
import { ConfiguredNominationForm } from './ConfiguredNominationForm'
import { ConfiguredSelection } from './ConfiguredSelection'
import { ManageEventNominations } from './ManageEventNominations'
import { Failure, Materials, WorkflowDialog } from './WorkflowCommon'
import { canOpenWorkflow, sectionStage, typeTrack, useStageNotice, useStageWindow, type WorkflowProps } from './workflowStage'
import { ApiError } from '../../lib/apiClient'
import type { AwardEvent, Stage } from '../../services/awardDirectoryService'
import { formatDate, managerApproval, overviewPath } from './awardPresentation'
import { NominationSteps } from '../DigitalPioneer/NominationProgress'
import './ConfiguredAwardWorkflow.css'

const labels: Record<string, [string, string]> = {
  nominate: ['Nomination', '提名'], mine: ['My nominations', '我的提名'], approvals: [managerApproval.en, managerApproval.zh],
  browse: ['Browse & Vote', '浏览与投票'], records: ['My voting records', '我的投票记录'], votes: ['My voting records', '我的投票记录'],
  scoring: ['Committee Scoring', '委员会评分'], results: ['Scores & rankings', '评分与排名'],
  'manage-nominations': ['Manage Nominations', '管理提名'],
}
const statuses: Record<NominationStatus, [string, string]> = { pending: ['Pending approval', '待审批'], approved: ['Approved', '已通过'], rejected: ['Returned', '已退回'] }
const statusColor: Record<NominationStatus, string> = { pending: 'blue', approved: 'green', rejected: 'red' }

function ApprovalTimeline({ event, locale, row }: WorkflowProps & { row: EventNomination }) {
  const zh = locale === 'zh'
  const language = zh ? 1 : 0
  const displayTime = (at: string) => formatDate(Date.parse(at), locale, undefined, event.definition.timezone)
  return <section aria-label={zh ? '审批时间线' : 'Approval timeline'}>
    <dl className="approval-dates">
      <div><dt>{zh ? '创建时间' : 'Created at'}</dt><dd><time dateTime={row.createdAt}>{displayTime(row.createdAt)}</time></dd></div>
      <div><dt>{zh ? '最近更新' : 'Last updated'}</dt><dd><time dateTime={row.updatedAt}>{displayTime(row.updatedAt)}</time></dd></div>
    </dl>
    <NominationSteps status={row.status} created={zh ? '已创建' : 'Created'} inApproval={zh ? '审批中' : 'In approval'}
      decision={row.status === 'pending' ? (zh ? '审批结果' : 'Decision') : statuses[row.status][language]} />
    <Badge color={statusColor[row.status]}>{statuses[row.status][language]}</Badge>
    {!!row.history.length && <ol className="approval-activity">
      {row.history.map(step => <li key={step.revision + '-' + step.status} data-status={step.status}>
        <strong>{step.status === 'pending'
          ? (step.revision === 1 ? (zh ? '已提交' : 'Submitted') : (zh ? '已重新提交' : 'Resubmitted'))
          : statuses[step.status][language]}</strong>{' '}
        <time dateTime={step.at}>{displayTime(step.at)}</time>
        {step.comment && <p>{zh ? 'HoD 意见' : 'HoD comment'} · {step.comment}</p>}
      </li>)}
    </ol>}
  </section>
}

function StageGate({ event, stage, children }: { event: AwardEvent; stage?: Stage; children: ReactNode }) {
  const { reason } = useStageWindow(event, stage)
  useStageNotice(reason)
  return reason ? <p role="status">{reason}</p> : children
}

export default function ConfiguredAwardWorkflow({ section, eventAccess, ...props }: WorkflowProps & {
  section: string; eventAccess?: UseQueryResult<WorkflowAccess>
}) {
  const { event, locale, userId } = props
  const navigate = useNavigate()
  const [search] = useSearchParams()
  const editId = section === 'nominate' ? search.get('edit') : null
  const nominationHeading = useRef<HTMLHeadingElement>(null)
  const showNomination = section === 'mine' || editId !== null
  useEffect(() => {
    if (!showNomination) return
    nominationHeading.current?.focus({ preventScroll: true })
    nominationHeading.current?.scrollIntoView?.({ block: 'start' })
  }, [showNomination, editId])
  const minePath = overviewPath(event) + '/mine'
  const zh = locale === 'zh'
  const workflowAccess = useQuery({ queryKey: [...workflowKey(userId, event.slug), 'access'],
    queryFn: () => awardWorkflow.access(event.slug), enabled: !eventAccess })
  const access = eventAccess ?? workflowAccess
  const a = access.data
  const allowed = canOpenWorkflow(a, section)
  if (section === 'scoring' && event.definition.scoringEnabled === false) {
    return <section className="event-content configured-workflow"><p role="status">
      {zh ? '本活动未启用评分。' : 'Scoring is disabled for this event.'}
    </p></section>
  }
  return <section className="event-content configured-workflow" key={JSON.stringify([event.id, userId, section])}>
    <h2 ref={nominationHeading} id={showNomination ? 'award-nomination-workflow' : undefined} tabIndex={showNomination ? -1 : undefined}>
      {editId !== null ? (zh ? '修改并重提' : 'Edit and resubmit')
        : section === 'results' && event.definition.scoringEnabled === false ? (zh ? '投票结果' : 'Voting results')
          : labels[section]?.[zh ? 1 : 0]}
    </h2>
    {access.error ? <Failure error={access.error} locale={locale} retry={() => void access.refetch()} />
      : !a ? <p role="status">…</p>
        : !allowed ? <p>{zh ? '当前账号没有本届活动的这项权限。' : 'Your account does not have this permission for this event.'}</p>
          : <StageGate event={event} stage={editId === null ? sectionStage(section) : 'resubmission'}>
            {section === 'results' && <WorkflowExport {...props} kind="votes" />}
            {section === 'nominate'
            ? editId === null ? <ConfiguredNominationForm {...props} nomineeDisplayName={a.nomineeDisplayName} done={() => navigate(minePath)} />
              : <Resubmission {...props} nomineeDisplayName={a.nomineeDisplayName} id={editId} done={() => navigate(minePath, { replace: true })} />
            : section === 'approvals' || section === 'mine' ? <>
                {section === 'approvals' && a.canManage && <WorkflowExport {...props} kind="approvals" />}
                <NominationList {...props} approvals={section === 'approvals'} canNominate={a.canNominate} />
              </>
              : section === 'manage-nominations' ? <ManageEventNominations {...props} />
                : <ConfiguredSelection {...props} access={a} section={section} />}</StageGate>}
  </section>
}

function WorkflowExport({ event, locale, kind }: WorkflowProps & { kind: 'approvals' | 'votes' }) {
  const zh = locale === 'zh'
  const votes = kind === 'votes'
  const label = votes ? (zh ? '导出投票明细（XLSX）' : 'Export voting details (XLSX)')
    : (zh ? '下载审批记录（XLSX）' : 'Download HoD Approvals (XLSX)')
  const download = useMutation({
    mutationFn: () => votes ? awardWorkflow.exportVotes(event.slug) : awardWorkflow.exportApprovals(event.slug),
    onSuccess: (file) => {
      const url = URL.createObjectURL(file)
      const link = document.createElement('a')
      link.href = url
      link.download = event.slug + (votes ? '-voting-details.xlsx' : '-hod-approvals.xlsx')
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    },
  })
  return <div className="workflow-actions">
    <button type="button" className="secondary" disabled={download.isPending} onClick={() => download.mutate()}>
      {download.isPending ? (zh ? '正在导出…' : 'Exporting…') : label}
    </button>
    <Failure error={download.error} locale={locale} />
  </div>
}

function useNominations({ event, userId }: WorkflowProps, approvals = false) {
  return useQuery({ queryKey: [...workflowKey(userId, event.slug), approvals ? 'approvals' : 'mine'],
    queryFn: () => approvals ? awardWorkflow.approvals(event.slug) : awardWorkflow.mine(event.slug), staleTime: 0 })
}

function Resubmission({ id, done, ...props }: WorkflowProps & { id: string; done: () => void; nomineeDisplayName?: string | null }) {
  const { event, locale, userId } = props
  const detail = useQuery({ queryKey: [...workflowKey(userId, event.slug), 'resubmit', id],
    queryFn: () => awardWorkflow.forResubmission(event.slug, id), staleTime: 0, gcTime: 0 })
  const missing = detail.error instanceof ApiError && detail.error.status === 404
  if (detail.error && !missing) return <Failure error={detail.error} locale={locale} retry={() => void detail.refetch()} />
  if (!detail.isFetchedAfterMount) return <p role="status">…</p>
  const original = detail.data
  const zh = locale === 'zh'
  return <>
    <Link className="textlink" to={overviewPath(event) + '/mine'}>← {labels.mine[zh ? 1 : 0]}</Link>
    {!missing && original?.submitterId === userId && original.status === 'rejected'
      ? <ConfiguredNominationForm {...props} original={original} done={done} />
      : <p role="alert">{zh ? '仅能修改自己当前被退回的提名。' : 'Only your current returned nomination can be resubmitted.'}</p>}
  </>
}

function NominationList({ approvals, canNominate, ...props }: WorkflowProps & { approvals: boolean; canNominate: boolean }) {
  const { event, locale, userId } = props
  const zh = locale === 'zh'
  const list = useNominations(props, approvals)
  const resubmission = useStageWindow(event, 'resubmission')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [checked, setChecked] = useState(() => new Map<string, number>())
  const [returnItems, setReturnItems] = useState<BatchDecision['items'] | null>(null)
  const [returnReason, setReturnReason] = useState('')
  const cache = useQueryClient()
  const batch = useMutation({
    mutationFn: (decision: BatchDecision) => awardWorkflow.decideBatch(event.slug, decision),
    onSuccess: () => {
      setChecked(new Map())
      setReturnItems(null)
      return cache.invalidateQueries({ queryKey: workflowKey(userId, event.slug) })
    },
    onError: () => { void list.refetch() },
  })
  if (list.error) return <Failure error={list.error} locale={locale} retry={() => void list.refetch()} />
  if (!list.data) return <p role="status">…</p>
  const selected = list.data.find(row => row.id === selectedId)
  const eligible = approvals ? list.data.filter(canBatchApprove) : []
  const checkedRows = eligible.filter(row => checked.get(row.id) === row.revision)
  const selectedItems = () => checkedRows.map(({ id, revision }) => ({ id, revision }))
  const canDecideBatch = checkedRows.length > 0 && !batch.isPending && !list.isFetching
  const returned = batch.variables?.decision === 'rejected'
  const processed = batch.data?.processed ?? 0
  const allChecked = eligible.length > 0 && checkedRows.length === eligible.length
  const updateChecked = (row: EventNomination, selected: boolean) => setChecked(previous => {
    const next = new Map(previous)
    if (selected) next.set(row.id, row.revision)
    else next.delete(row.id)
    return next
  })
  const nominationPath = overviewPath(event) + '/nominate'
  const editLabel = zh ? '修改并重提' : 'Edit and resubmit'
  const displayTime = (at: string) => formatDate(Date.parse(at), locale, undefined, event.definition.timezone)
  return <>
    <div className="workflow-review-toolbar">
      {(eligible.length > 0 || batch.isSuccess) && <div className="workflow-review-batch">
        {eligible.length > 0 && <>
          <button type="button" className="secondary" disabled={!canDecideBatch}
            onClick={() => batch.mutate({ items: selectedItems(), decision: 'approved' })}>
            {zh ? `批量通过（${checkedRows.length}）` : `Approve selected (${checkedRows.length})`}
          </button>
          <button type="button" className="secondary" aria-haspopup="dialog" disabled={!canDecideBatch}
            onClick={() => { batch.reset(); setReturnReason(''); setReturnItems(selectedItems()) }}>
            {zh ? `批量退回（${checkedRows.length}）` : `Return selected (${checkedRows.length})`}
          </button>
        </>}
        {batch.isSuccess && <span role="status">{zh ? `已${returned ? '退回' : '通过'} ${processed} 条提名`
          : `${returned ? 'Returned' : 'Approved'} ${processed} ${processed === 1 ? 'nomination' : 'nominations'}.`}</span>}
      </div>}
      <button type="button" className="textlink" disabled={list.isFetching || batch.isPending} onClick={() => void list.refetch()}>{zh ? '刷新' : 'Refresh'}</button>
    </div>
    {!returnItems && <Failure error={batch.error} locale={locale} />}
    {!list.data.length && <p>{zh ? '暂无提名。' : 'No nominations yet.'}</p>}
    {!!list.data.length && <div className="workflow-table"><table className="workflow-review-list">
      <thead><tr>
        {eligible.length > 0 && <th className="workflow-review-select" scope="col">
          <Checkbox size="sm" aria-label={zh ? '全选可审批的提名' : 'Select all approvable nominations'} checked={allChecked}
            indeterminate={!allChecked && checkedRows.length > 0} disabled={batch.isPending}
            onChange={e => setChecked(e.currentTarget.checked ? new Map(eligible.map(row => [row.id, row.revision])) : new Map())} />
        </th>}
        {(zh ? ['提名', '最近更新', '状态'] : ['Nomination', 'Last updated', 'Status']).map(label => <th key={label} scope="col">{label}</th>)}
      </tr></thead>
      <tbody>{list.data.map(row => <tr key={row.id} className={approvals ? 'workflow-detail-row' : 'workflow-review-row'}
        onDoubleClick={approvals ? () => setSelectedId(row.id) : undefined}>
        {eligible.length > 0 && <td className="workflow-review-select" onDoubleClick={e => e.stopPropagation()}>
          {canBatchApprove(row) && <Checkbox size="sm" aria-label={zh ? `选择 ${row.title}` : `Select ${row.title}`}
            checked={checked.get(row.id) === row.revision} disabled={batch.isPending}
            onChange={e => updateChecked(row, e.currentTarget.checked)} />}
        </td>}
        <td><button className="textlink workflow-record" type="button" aria-haspopup="dialog" onClick={() => setSelectedId(row.id)}>{row.title}</button>
          <div className="nomination-meta">{typeTrack(event, row.nominationType, row.trackId, locale)}{approvals && ' · ' + row.submitterName}</div>
        </td>
        <td><time dateTime={row.updatedAt}>{displayTime(row.updatedAt)}</time></td>
        <td><Badge color={statusColor[row.status]}>{statuses[row.status][zh ? 1 : 0]}</Badge></td>
      </tr>)}</tbody>
    </table></div>}
    {returnItems && <WorkflowDialog title={zh ? `退回 ${returnItems.length} 条提名` : `Return ${returnItems.length} selected`} locale={locale}
      busy={batch.isPending} onClose={() => setReturnItems(null)}>
      <form className="workflow-form" onSubmit={e => {
        e.preventDefault()
        if (!batch.isPending && returnReason.trim())
          batch.mutate({ items: returnItems, decision: 'rejected', comment: returnReason.trim() })
      }}>
        <fieldset disabled={batch.isPending}>
          <label className="field">{zh ? '所有选中提名的退回理由' : 'Reason for returning all selected nominations'}
            <textarea required rows={3} maxLength={5000} value={returnReason} onChange={e => setReturnReason(e.target.value)} />
          </label>
          <button className="secondary" disabled={!returnReason.trim()}>{zh ? '确认退回' : 'Confirm return'}</button>
        </fieldset>
        <Failure error={batch.error} locale={locale} />
      </form>
    </WorkflowDialog>}
    <WorkflowDialog title={selected?.title} locale={locale} onClose={() => setSelectedId(null)}>
      {selected && <>
        <p className="nomination-meta">{typeTrack(event, selected.nominationType, selected.trackId, locale)} · {selected.submitterName}
          {selected.department && ' · ' + selected.department}</p>
        <ApprovalTimeline {...props} row={selected} />
        {!approvals && selected.status === 'rejected' && canNominate && (resubmission.open
          ? <Link className="secondary" to={nominationPath + '?edit=' + encodeURIComponent(selected.id)}>{editLabel}</Link>
          : <Button disabled title={resubmission.reason}>{editLabel}</Button>)}
        <h3>{zh ? '已提交表单' : 'Submitted form'}</h3>
        <Materials {...props} row={selected} autoPreview showEmpty />
        {approvals && selected.status === 'pending' && selected.canDecide !== false &&
          <ApprovalDecision key={selected.id + ':' + selected.revision} {...props} row={selected} />}
        {approvals && selected.status === 'pending' && selected.canDecide === false && selected.submitterId === userId &&
          <p>{zh ? '此提名需由其他审批人审核。' : 'A different approver must review your nomination.'}</p>}
      </>}
    </WorkflowDialog>
  </>
}

function canBatchApprove(row: EventNomination) {
  return row.status === 'pending' && row.canDecide === true
}

function ApprovalDecision({ row, event, userId, locale }: WorkflowProps & { row: EventNomination }) {
  const [comment, setComment] = useState('')
  const [decision, setDecision] = useState<'approved' | 'rejected'>('approved')
  const zh = locale === 'zh'
  const cache = useQueryClient()
  const act = useMutation({ mutationFn: () => awardWorkflow.decide(event.slug, row.id, row.revision, decision, comment.trim()),
    onSuccess: () => cache.invalidateQueries({ queryKey: workflowKey(userId, event.slug) }) })
  const submit = (e: FormEvent) => { e.preventDefault(); if (!act.isPending && (decision !== 'rejected' || comment.trim())) act.mutate() }
  return <form className="workflow-form" onSubmit={submit}><fieldset disabled={act.isPending}>
    <label className="field">{zh ? '审批决定' : 'Decision'}<select value={decision} onChange={e => setDecision(e.target.value === 'approved' ? 'approved' : 'rejected')}>
      <option value="approved">{zh ? '批准' : 'Approve'}</option><option value="rejected">{zh ? '退回修改' : 'Return for revision'}</option></select></label>
    <label className="field">{zh ? 'HoD 意见' : 'HoD comment'}{decision === 'rejected' && ' *'}<textarea rows={2} maxLength={5000}
      required={decision === 'rejected'} value={comment} onChange={e => setComment(e.target.value)}/></label>
    <button className="secondary" disabled={decision === 'rejected' && !comment.trim()}>{zh ? '确认审批决定' : 'Confirm decision'}</button>
  </fieldset><Failure error={act.error} locale={locale} /></form>
}

import { useState, type FormEvent, type ReactNode } from 'react'
import { Badge } from '@mantine/core'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { awardWorkflow, workflowKey, type EventNomination, type NominationStatus } from '../../services/configuredAwardWorkflow'
import { ConfiguredNominationForm } from './ConfiguredNominationForm'
import { ConfiguredSelection } from './ConfiguredSelection'
import { ManageEventNominations } from './ManageEventNominations'
import { Failure, Materials } from './WorkflowCommon'
import { sectionStage, stageNotice, typeTrack, useStageNotice, useStageWindow, type WorkflowProps } from './workflowStage'
import { notifyEntryClosed } from '../../lib/entryNotice'
import type { AwardEvent, Stage } from '../../services/awardDirectoryService'
import { formatDate, overviewPath } from './awardPresentation'
import { NominationSteps } from '../DigitalPioneer/NominationProgress'
import './ConfiguredAwardWorkflow.css'

const labels: Record<string, [string, string]> = {
  nominate: ['Nomination', '提名'], mine: ['My nominations', '我的提名'], approvals: ['HoD approvals', 'HoD 审批'],
  browse: ['Browse & Vote', '浏览与投票'], records: ['My voting records', '我的投票记录'], votes: ['My voting records', '我的投票记录'],
  scoring: ['Committee Scoring', '委员会评分'], results: ['Scores & rankings', '评分与排名'],
  'manage-nominations': ['Manage Nominations', '管理提名'],
}
const statuses: Record<NominationStatus, [string, string]> = { pending: ['Pending approval', '待审批'], approved: ['Approved', '已通过'], rejected: ['Returned', '已退回'] }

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
    <Badge color={row.status === 'rejected' ? 'red' : row.status === 'approved' ? 'green' : 'blue'}>{statuses[row.status][language]}</Badge>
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

export default function ConfiguredAwardWorkflow({ section, ...props }: WorkflowProps & { section: string }) {
  const { event, locale, userId } = props
  const navigate = useNavigate()
  const zh = locale === 'zh'
  const access = useQuery({ queryKey: [...workflowKey(userId, event.slug), 'access'], queryFn: () => awardWorkflow.access(event.slug) })
  const a = access.data
  const allowed = !!a && (section === 'mine' || section === 'nominate' && a.canNominate || section === 'approvals' && a.canApprove ||
    section === 'browse' && (a.canVote || a.canScore || a.canManage) || ['votes', 'records'].includes(section) && a.canVote ||
    section === 'scoring' && a.canScore || section === 'results' && (a.canScore || a.canManage) ||
    section === 'manage-nominations' && a.canManage)
  return <section className="event-content configured-workflow" key={JSON.stringify([event.id, userId, section])}>
    <h2>{labels[section]?.[zh ? 1 : 0]}</h2>
    {access.error ? <Failure error={access.error} locale={locale} retry={() => void access.refetch()} />
      : !a ? <p role="status">…</p>
        : !allowed ? <p>{zh ? '当前账号没有本届活动的这项权限。' : 'Your account does not have this permission for this event.'}</p>
          : <StageGate event={event} stage={sectionStage(section)}>{section === 'nominate' ? <ConfiguredNominationForm {...props} done={() => navigate(overviewPath(event) + '/mine')} />
            : section === 'approvals' || section === 'mine' ? <NominationList {...props} approvals={section === 'approvals'} canNominate={a.canNominate} />
              : section === 'manage-nominations' ? <ManageEventNominations {...props} />
                : <ConfiguredSelection {...props} access={a} section={section} />}</StageGate>}
  </section>
}

function NominationList({ approvals, canNominate, ...props }: WorkflowProps & { approvals: boolean; canNominate: boolean }) {
  const { event, locale, userId } = props
  const zh = locale === 'zh'
  const list = useQuery({ queryKey: [...workflowKey(userId, event.slug), approvals ? 'approvals' : 'mine'],
    queryFn: () => approvals ? awardWorkflow.approvals(event.slug) : awardWorkflow.mine(event.slug) })
  const [editId, setEditId] = useState<string | null>(null)
  if (list.error) return <Failure error={list.error} locale={locale} retry={() => void list.refetch()} />
  if (!list.data) return <p role="status">…</p>
  const edited = list.data.find(item => item.id === editId)
  if (!approvals && edited?.status === 'rejected' && canNominate) return <>
    <button type="button" className="textlink" onClick={() => setEditId(null)}>← {labels.mine[zh ? 1 : 0]}</button>
    <StageGate event={event} stage="resubmission"><ConfiguredNominationForm {...props} original={edited} done={() => setEditId(null)} /></StageGate></>
  return <>
    {!list.data.length && <p>{zh ? '暂无提名。' : 'No nominations yet.'}</p>}
    {list.data.map(row => {
      const meta = typeTrack(event, row.nominationType, row.trackId, locale) + ' · ' + (statuses[row.status]?.[zh ? 1 : 0] ?? row.status)
      const detailsLabel = zh ? '提名材料与审批记录' : 'Nomination details and activity'
      if (approvals) return <article className="workflow-card" key={row.id}>
        <h3>{row.title}</h3><p>{meta}</p><p>{row.submitterName} · {row.department}</p>
        <details><summary>{detailsLabel}</summary><ApprovalTimeline {...props} row={row} /><Materials {...props} row={row} /></details>
        {row.status === 'pending' && row.canDecide !== false && <ApprovalDecision {...props} row={row} />}
        {row.status === 'pending' && row.canDecide === false && row.submitterId === userId
          && <p>{zh ? '此提名需由其他审批人审核。' : 'A different approver must review your nomination.'}</p>}
      </article>
      return <details className="nomination-row" name="my-award-nominations" key={row.id}>
        <summary><strong>{row.title}</strong><span className="nomination-meta">{meta}</span>
          <span className="nomination-details-label">{zh ? '查看表单和进度' : 'View form and activity'}</span>
        </summary>
        <h3>{detailsLabel}</h3>
        <ApprovalTimeline {...props} row={row} />
        {row.status === 'rejected' && canNominate && <button type="button" className="secondary" onClick={() => {
          const reason = stageNotice(event, 'resubmission')
          if (reason) notifyEntryClosed(reason)
          else setEditId(row.id)
        }}>{zh ? '修改并重提' : 'Edit and resubmit'}</button>}
        <h3>{zh ? '已提交表单' : 'Submitted form'}</h3>
        <dl className="workflow-answers">
          <div><dt>{zh ? '提名名称' : 'Nomination title'}</dt><dd>{row.title}</dd></div>
          <div><dt>{zh ? '类型与赛道' : 'Type and track'}</dt><dd>{typeTrack(event, row.nominationType, row.trackId, locale)}</dd></div>
          <div><dt>{zh ? '提名人' : 'Submitted by'}</dt><dd>{row.submitterName}</dd></div>
          <div><dt>{zh ? '部门' : 'Department'}</dt><dd>{row.department || '—'}</dd></div>
        </dl>
        <Materials {...props} row={row} showEmpty />
      </details>
    })}
  </>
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

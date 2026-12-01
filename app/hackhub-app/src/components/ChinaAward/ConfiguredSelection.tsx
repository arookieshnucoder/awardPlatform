import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { EntryKind } from '../../services/awardDirectoryService'
import { awardWorkflow, workflowKey, type Candidate, type Evaluation, type WorkflowAccess } from '../../services/configuredAwardWorkflow'
import { CandidateMaterials, Failure } from './WorkflowCommon'
import { stageNotice, typeTrack, useStageWindow, type WorkflowProps } from './workflowStage'
import { notifyEntryClosed } from '../../lib/entryNotice'
import { entryKinds, kindLabel } from './registrationRules'
import { text } from './awardPresentation'
import { AwardCandidateCard, CandidateDetailsDialog } from './AwardCandidateCard'

type Props = WorkflowProps & { access: WorkflowAccess }
export function ConfiguredSelection({ section, ...props }: Props & { section: string }) {
  const { event, locale, userId, access } = props
  const zh = locale === 'zh'
  const kinds = entryKinds(event.definition.nominationType)
  const [kind, setKind] = useState<EntryKind>(kinds[0])
  const [trackId, setTrack] = useState('')
  const [records, setRecords] = useState(false)
  const [viewedCandidate, setViewedCandidate] = useState<Candidate | null>(null)
  const onlyMine = ['records', 'votes'].includes(section) || records
  const matches = (c: { nominationType: EntryKind; trackId: string }) => c.nominationType === kind && (!trackId || c.trackId === trackId)
  const key = workflowKey(userId, event.slug)
  const scoring = section === 'scoring'
  const results = section === 'results'
  const browse = !scoring && !results
  const candidates = useQuery({ queryKey: [...key, onlyMine ? 'votes' : 'candidates'], enabled: browse,
    queryFn: () => onlyMine ? awardWorkflow.myVotes(event.slug) : awardWorkflow.candidates(event.slug) })
  const sheets = useQuery({ queryKey: [...key, 'evaluations'], enabled: scoring, queryFn: () => awardWorkflow.evaluations(event.slug) })
  const totals = useQuery({ queryKey: [...key, 'results'], enabled: results, queryFn: () => awardWorkflow.results(event.slug) })
  const cache = useQueryClient()
  const [notice, setNotice] = useState('')
  const vote = useMutation({ mutationFn: (candidate: Candidate) => awardWorkflow.vote(event.slug, candidate.id, candidate.voted), onSuccess: async (_, candidate) => {
    setNotice(candidate.voted ? (zh ? '已撤票。' : 'Vote withdrawn.') : (zh ? '投票已记录。' : 'Vote recorded.'))
    await Promise.all(['candidates', 'votes', 'evaluations', 'results'].map(list => cache.invalidateQueries({ queryKey: [...key, list] })))
  } })
  const window = useStageWindow(event, scoring ? 'scoring' : 'voting')
  const quota = event.definition.votingByType?.[kind]
  const shared = event.definition.voting
  const poolKey = (candidate: Candidate) => {
    const byType = event.definition.votingByType?.[candidate.nominationType]
    if (byType?.scope === 'event') return candidate.nominationType
    if (!byType && event.definition.poolMode === 'combined') return candidate.trackId
    return candidate.nominationType + ':' + candidate.trackId
  }
  const usage = new Map<string, number>()
  for (const candidate of candidates.data ?? []) {
    if (candidate.voted) { const pool = poolKey(candidate); usage.set(pool, (usage.get(pool) ?? 0) + 1) }
  }
  const shown = scoring ? sheets.data?.filter(row => matches(row.candidate)) : results ? totals.data?.filter(matches) : candidates.data?.filter(matches)
  const query = scoring ? sheets : results ? totals : candidates
  if (query.error) return <Failure error={query.error} locale={locale} retry={() => void query.refetch()} />
  return <>
    <div className="workflow-filters">
      <div className="workflow-switch" aria-label={zh ? '提名类型' : 'Nomination type'}>{kinds.map(k =>
        <button type="button" aria-pressed={kind === k} key={k} onClick={() => setKind(k)}>{kindLabel(k, locale)}</button>)}</div>
      <label className="field">{zh ? '赛道' : 'Track'}<select value={trackId} onChange={e => setTrack(e.target.value)}>
        <option value="">{zh ? '所有赛道' : 'All tracks'}</option>
        {event.definition.tracks.map(t => <option key={t.id} value={t.id}>{text(t.name, locale)}</option>)}</select></label>
      {section === 'browse' && access.canVote && <button type="button" className="textlink" onClick={() => setRecords(!records)}>
        {records ? (zh ? '查看候选名单' : 'View candidates') : (zh ? '我的投票记录' : 'My voting records')}</button>}
    </div>
    {!window.open && !results && <p role="status">{window.reason}</p>}
    {browse && (quota ? <p>{zh ? (quota.scope === 'track' ? '每条赛道' : '本类型所有赛道合计') + '最多 ' + quota.limit + ' 票。'
      : 'Up to ' + quota.limit + (quota.scope === 'track' ? ' votes per track.' : ' votes across all tracks of this type.')}</p>
      : shared && <p>{zh ? '每组最多 ' + shared.votesPerPool + ' 票。' : 'Up to ' + shared.votesPerPool + ' votes per pool.'}
        {shared.sameDepartmentLimit != null && (zh ? ' 同部门最多 ' + shared.sameDepartmentLimit + ' 票。' : ' Same-department limit: ' + shared.sameDepartmentLimit + '.')}</p>)}
    <Failure error={vote.error} locale={locale} />
    {query.isPending && <p role="status">…</p>}{notice && <p role="status">{notice}</p>}
    {shown?.length === 0 && <p>{zh ? '当前筛选条件下暂无记录。' : 'No entries match these filters.'}</p>}
    {browse && <div className="candidate-grid">{candidates.data?.filter(matches).map(candidate => {
      const limit = quota?.limit ?? shared?.votesPerPool
      const used = usage.get(poolKey(candidate)) ?? 0
      const allowed = access.canVote && limit != null && (candidate.voted ? (quota?.allowWithdrawal ?? shared?.allowWithdrawal) : used < limit)
      return <AwardCandidateCard key={candidate.id} {...props} candidate={candidate} onView={setViewedCandidate}>
        {access.canVote && limit != null && <p>{zh ? '该票池已用 ' : 'Votes used in this pool: '}{used} / {limit}</p>}
        {access.canVote && <button type="button" className="secondary" aria-pressed={candidate.voted} disabled={!allowed || vote.isPending}
          onClick={() => {
            const reason = stageNotice(event, 'voting')
            if (reason) notifyEntryClosed(reason)
            else vote.mutate(candidate)
          }}>{candidate.voted
          ? ((quota?.allowWithdrawal ?? shared?.allowWithdrawal) ? (zh ? '撤票' : 'Withdraw vote') : (zh ? '已投票' : 'Voted'))
          : (zh ? '投票' : 'Vote')}</button>}
      </AwardCandidateCard>
    })}</div>}
    {browse && <CandidateDetailsDialog {...props} candidate={viewedCandidate} onClose={() => setViewedCandidate(null)} />}
    {scoring && sheets.data?.filter(row => matches(row.candidate)).map(sheet => <ScoreSheet
      key={JSON.stringify([sheet.candidate.id, sheet.scores, sheet.comment])} {...props} sheet={sheet} open={window.open}
      onSaved={() => setNotice((zh ? '评分已保存 · ' : 'Rating saved · ') + sheet.candidate.title)} />)}
    {results && !!shown?.length && <div className="workflow-table"><table><thead><tr>
      {(zh ? ['名次', '提名', '赛道', '平均分', '评分人数', '票数'] : ['Rank', 'Nomination', 'Track', 'Average score', 'Evaluations', 'Votes']).map(h => <th key={h} scope="col">{h}</th>)}
    </tr></thead><tbody>{totals.data?.filter(matches).map(t => <tr key={t.id}><td>{t.rank ?? '—'}</td><td>{t.title}</td><td>{typeTrack(event, t.nominationType, t.trackId, locale)}</td>
      <td>{t.averageScore?.toFixed(2) ?? '—'}</td><td>{t.scoreCount}</td><td>{t.voteCount}</td></tr>)}</tbody></table></div>}
  </>
}

function ScoreSheet({ sheet, open, onSaved, ...props }: Props & { sheet: Evaluation; open: boolean; onSaved: () => void }) {
  const { event, locale, userId } = props
  const zh = locale === 'zh'
  const [values, setValues] = useState<string[]>(() => sheet.criteria.map((_, i) => String(sheet.scores?.[i] ?? '')))
  const [comment, setComment] = useState(sheet.comment ?? '')
  const cache = useQueryClient()
  const complete = !!values.length && values.every(value => Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 10)
  const weighted = complete ? sheet.criteria.reduce((sum, c, i) => sum + c.weight * Number(values[i]) / 100, 0).toFixed(2) : '—'
  const save = useMutation({ mutationFn: () => awardWorkflow.evaluate(event.slug, sheet.candidate.id, values.map(Number), comment),
    onSuccess: () => { onSaved(); return cache.invalidateQueries({ queryKey: workflowKey(userId, event.slug) }) } })
  const submit = (e: FormEvent) => { e.preventDefault(); if (open && complete && !save.isPending) save.mutate() }
  return <details className="workflow-card" open={!sheet.scores || undefined}>
    <summary>{sheet.candidate.title} · {typeTrack(event, sheet.candidate.nominationType, sheet.candidate.trackId, locale)}
      {sheet.weightedTotal != null && ' · ' + sheet.weightedTotal.toFixed(2)}</summary>
    <CandidateMaterials {...props} id={sheet.candidate.id} />
    {sheet.criteria.length ? <form onSubmit={submit}><fieldset disabled={!open || save.isPending}>
      {sheet.criteria.map((criterion, index) => <label className="field" key={index}>{criterion.label} · {criterion.weight}%
        <input type="number" required min={1} max={10} step={1} value={values[index]} onChange={e => setValues(values.map((old, i) => i === index ? e.target.value : old))}/></label>)}
      <label className="field">{zh ? '评语' : 'Comments'}<textarea rows={2} value={comment} maxLength={3000} onChange={e => setComment(e.target.value)} /></label>
      <p>{zh ? '加权总分' : 'Weighted total'} · {weighted}</p>
      <button className="secondary" disabled={!complete}>{sheet.scores ? (zh ? '更新评分' : 'Update rating') : (zh ? '提交评分' : 'Submit rating')}</button>
    </fieldset><Failure error={save.error} locale={locale}/></form>
      : <p>{zh ? '这条提名尚无适用的评分标准。' : 'No scoring criteria are available for this nomination.'}</p>}
  </details>
}

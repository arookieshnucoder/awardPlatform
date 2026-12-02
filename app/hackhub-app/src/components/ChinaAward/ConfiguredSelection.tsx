import { Fragment, useId, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { IconChevronDown, IconChevronUp, IconSearch } from '@tabler/icons-react'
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
  const [search, setSearch] = useState('')
  const [department, setDepartment] = useState('')
  const [records, setRecords] = useState(false)
  const [viewedCandidate, setViewedCandidate] = useState<Candidate | null>(null)
  const [expandedResult, setExpandedResult] = useState<string | null>(null)
  const onlyMine = ['records', 'votes'].includes(section) || records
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
  const entries = scoring ? sheets.data?.map(row => row.candidate) : results ? totals.data : candidates.data
  const typed = entries?.filter(row => row.nominationType === kind) ?? []
  const departments = [...new Set(typed.map(row => row.department?.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b))
  const counts = new Map<string, number>()
  for (const row of typed) counts.set(row.trackId, (counts.get(row.trackId) ?? 0) + 1)
  const searchTerm = search.trim().toLowerCase()
  const shown = new Set(typed.filter(row => (!trackId || row.trackId === trackId) &&
    (!department || row.department?.trim() === department) &&
    (!searchTerm || row.title.toLowerCase().includes(searchTerm) || row.department?.toLowerCase().includes(searchTerm))).map(row => row.id))
  const query = scoring ? sheets : results ? totals : candidates
  if (query.error) return <Failure error={query.error} locale={locale} retry={() => void query.refetch()} />
  return <>
    <div className="workflow-filter-panel">
      <div className="workflow-filters">
        <div className="workflow-switch" role="group" aria-label={zh ? '提名类型' : 'Nomination type'}>{kinds.map(k =>
          <button type="button" aria-pressed={kind === k} key={k} onClick={() => {
            if (kind !== k) { setKind(k); setTrack(''); setDepartment(''); setExpandedResult(null) }
          }}>{kindLabel(k, locale)}</button>)}</div>
        {section === 'browse' && access.canVote && <button type="button" className="textlink" onClick={() => setRecords(!records)}>
          {records ? (zh ? '查看候选名单' : 'View candidates') : (zh ? '我的投票记录' : 'My voting records')}</button>}
      </div>
      <div className="workflow-track-tabs" role="group" aria-label={zh ? '按赛道筛选' : 'Filter by award track'}>
        {[{ id: '', name: { en: 'All nominees', zh: '全部候选' } }, ...event.definition.tracks].map(track =>
          <button type="button" key={track.id} aria-pressed={track.id === trackId} onClick={() => {
            setTrack(track.id); setExpandedResult(null)
          }}>{text(track.name, locale)} <span>{track.id ? counts.get(track.id) ?? 0 : typed.length}</span></button>)}
      </div>
      <div className="workflow-filter-fields">
        <label className="field">{zh ? '搜索提名' : 'Search nominations'}
          <span className="workflow-search"><IconSearch size={16} aria-hidden />
            <input type="search" value={search} onChange={e => { setSearch(e.target.value); setExpandedResult(null) }} />
          </span>
        </label>
        <label className="field">{zh ? '部门' : 'Department'}<select value={department} onChange={e => {
          setDepartment(e.target.value); setExpandedResult(null)
        }}><option value="">{zh ? '所有部门' : 'All departments'}</option>
          {department && !departments.includes(department) && <option value={department}>{department}</option>}
          {departments.map(value => <option key={value} value={value}>{value}</option>)}</select></label>
      </div>
    </div>
    {!window.open && !results && <p role="status">{window.reason}</p>}
    {browse && (quota ? <p>{zh ? (quota.scope === 'track' ? '每条赛道' : '本类型所有赛道合计') + '最多 ' + quota.limit + ' 票。'
      : 'Up to ' + quota.limit + (quota.scope === 'track' ? ' votes per track.' : ' votes across all tracks of this type.')}</p>
      : shared && <p>{zh ? '每组最多 ' + shared.votesPerPool + ' 票。' : 'Up to ' + shared.votesPerPool + ' votes per pool.'}
        {shared.sameDepartmentLimit != null && (zh ? ' 同部门最多 ' + shared.sameDepartmentLimit + ' 票。' : ' Same-department limit: ' + shared.sameDepartmentLimit + '.')}</p>)}
    <Failure error={vote.error} locale={locale} />
    {query.isPending && <p role="status">…</p>}{notice && <p role="status">{notice}</p>}
    {entries && !shown.size && <p>{zh ? '当前筛选条件下暂无记录。' : 'No entries match these filters.'}</p>}
    {browse && <div className="candidate-grid">{candidates.data?.filter(row => shown.has(row.id)).map(candidate => {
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
    {scoring && sheets.data?.filter(row => shown.has(row.candidate.id)).map(sheet => <ScoreSheet
      key={JSON.stringify([sheet.candidate.id, sheet.scores, sheet.comment])} {...props} sheet={sheet} open={window.open}
      onSaved={() => setNotice((zh ? '评分已保存 · ' : 'Rating saved · ') + sheet.candidate.title)} />)}
    {results && !!shown.size && <div className="workflow-table"><table><thead><tr>
      {(zh ? ['名次', '提名', '赛道', '平均分', '评分人数', '票数'] : ['Rank', 'Nomination', 'Track', 'Average score', 'Evaluations', 'Votes']).map(h => <th key={h} scope="col">{h}</th>)}
    </tr></thead><tbody>{totals.data?.filter(row => shown.has(row.id)).map(row => {
      const expanded = expandedResult === row.id
      const detailsId = 'result-details-' + row.id
      return <Fragment key={row.id}>
        <tr><td>{row.rank ?? '—'}</td>
          <td><button type="button" className="textlink workflow-result-toggle" aria-expanded={expanded} aria-controls={expanded ? detailsId : undefined}
            onClick={() => setExpandedResult(expanded ? null : row.id)}>{row.title}{expanded ? <IconChevronUp size={16} /> : <IconChevronDown size={16} />}</button></td>
          <td>{typeTrack(event, row.nominationType, row.trackId, locale)}</td>
          <td>{row.averageScore?.toFixed(2) ?? '—'}</td><td>{row.scoreCount}</td><td>{row.voteCount}</td>
        </tr>
        {expanded && <tr className="workflow-result-details"><td colSpan={6} id={detailsId}><RankingBreakdown {...props} id={row.id} /></td></tr>}
      </Fragment>
    })}</tbody></table></div>}
  </>
}

function RankingBreakdown({ event, locale, userId, id }: WorkflowProps & { id: string }) {
  const zh = locale === 'zh'
  const details = useQuery({ queryKey: [...workflowKey(userId, event.slug), 'result-details', id],
    queryFn: () => awardWorkflow.resultDetails(event.slug, id) })
  if (details.error) return <Failure error={details.error} locale={locale} retry={() => void details.refetch()} />
  if (!details.data) return <p role="status">{zh ? '正在加载评分明细…' : 'Loading score details…'}</p>
  const { criteria, evaluations } = details.data
  if (!evaluations.length) return <p>{zh ? '暂无评分明细。' : 'No scores yet.'}</p>
  return <div className="workflow-table"><table aria-label={zh ? '评分明细' : 'Score details'}>
    <thead><tr><th scope="col">{zh ? '评审' : 'Reviewer'}</th>
      {criteria.map((criterion, index) => <th scope="col" key={index}>
        {(zh ? criterion.labelZh || criterion.label : criterion.label)} · {criterion.weight}%
      </th>)}
      <th scope="col">{zh ? '加权总分' : 'Weighted total'}</th><th scope="col">{zh ? '评语' : 'Comments'}</th>
    </tr></thead>
    <tbody>{evaluations.map(row => <tr key={row.scorerId}>
      <th scope="row">{row.scorerName}</th>
      {criteria.map((_, index) => <td key={index}>{row.scores[index] ?? '—'}</td>)}
      <td>{row.weightedTotal.toFixed(2)}</td><td>{row.comment || '—'}</td>
    </tr>)}</tbody>
  </table></div>
}

function ScoreSheet({ sheet, open, onSaved, ...props }: Props & { sheet: Evaluation; open: boolean; onSaved: () => void }) {
  const { event, locale, userId } = props
  const zh = locale === 'zh'
  const explanationId = useId()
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
      {sheet.criteria.map((criterion, index) => <div key={index}>
        <label className="field">{(zh ? criterion.labelZh || criterion.label : criterion.label)} · {criterion.weight}%
          <input type="number" required min={1} max={10} step={1} value={values[index]}
            aria-describedby={criterion.description ? explanationId + '-' + index : undefined}
            onChange={e => setValues(values.map((old, i) => i === index ? e.target.value : old))}/>
        </label>
        {criterion.description && <p id={explanationId + '-' + index}>{text(criterion.description, locale)}</p>}
      </div>)}
      <label className="field">{zh ? '评语' : 'Comments'}<textarea rows={2} value={comment} maxLength={3000} onChange={e => setComment(e.target.value)} /></label>
      <p>{zh ? '加权总分' : 'Weighted total'} · {weighted}</p>
      <button className="secondary" disabled={!complete}>{sheet.scores ? (zh ? '更新评分' : 'Update rating') : (zh ? '提交评分' : 'Submit rating')}</button>
    </fieldset><Failure error={save.error} locale={locale}/></form>
      : <p>{zh ? '这条提名尚无适用的评分标准。' : 'No scoring criteria are available for this nomination.'}</p>}
  </details>
}

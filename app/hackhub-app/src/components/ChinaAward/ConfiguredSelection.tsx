import { Fragment, useEffect, useId, useState, type FormEvent } from 'react'
import { ActionIcon, Button, Popover, Text, VisuallyHidden } from '@mantine/core'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { IconChevronDown, IconChevronUp, IconInfoCircle, IconSearch, IconTrash } from '@tabler/icons-react'
import type { EntryKind } from '../../services/awardDirectoryService'
import { awardWorkflow, workflowKey, type Candidate, type Evaluation, type WorkflowAccess } from '../../services/configuredAwardWorkflow'
import { CandidateMaterials, Failure, WorkflowDialog } from './WorkflowCommon'
import { stageNotice, typeTrack, useStageWindow, type WorkflowProps } from './workflowStage'
import { notifyEntryClosed } from '../../lib/entryNotice'
import { entryKinds, kindLabel } from './registrationRules'
import { text } from './awardPresentation'
import { AwardCandidateCard, CandidateDetailsDialog } from './AwardCandidateCard'
import { VoteCart, VoteCartItem } from '../VoteCart'

type Props = WorkflowProps & { access: WorkflowAccess }
export function ConfiguredSelection({ section, ...props }: Props & { section: string }) {
  const { event, locale, userId, access } = props
  const zh = locale === 'zh'
  const kinds = entryKinds(event.definition.nominationType)
  const [kind, setKind] = useState<EntryKind>(kinds[0])
  const [trackId, setTrack] = useState('')
  const [search, setSearch] = useState('')
  const [department, setDepartment] = useState('')
  const [cartOpened, setCartOpened] = useState(false)
  const [locateId, setLocateId] = useState<string | null>(null)
  const [viewedCandidate, setViewedCandidate] = useState<Candidate | null>(null)
  const [selectedRating, setSelectedRating] = useState<string | null>(null)
  const [expandedResult, setExpandedResult] = useState<string | null>(null)
  const onlyMine = ['records', 'votes'].includes(section)
  const key = workflowKey(userId, event.slug)
  const scoring = section === 'scoring'
  const results = section === 'results'
  const scoredResults = event.definition.scoringEnabled !== false
  const browse = !scoring && !results
  const recommendationKey = section === 'browse' ? event.definition.forms[kind]?.find(field =>
    field.type === 'text' && (!field.ownerOnly || event.owner)
    && (field.key === 'recommendation' || field.label.trim().toLowerCase() === 'one-sentence recommendation')
  )?.key : undefined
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
  const changeVote = (candidate: Candidate) => {
    const reason = stageNotice(event, 'voting')
    if (reason) notifyEntryClosed(reason)
    else vote.mutate(candidate)
  }
  const window = useStageWindow(event, scoring ? 'scoring' : 'voting')
  const quota = event.definition.votingByType?.[kind]
  const shared = event.definition.voting
  const voteLimit = quota?.limit ?? shared?.votesPerPool
  const votingScope = quota?.scope === 'track' ? (zh ? '每条赛道' : 'per track')
    : quota ? (zh ? '本类型所有赛道合计' : 'across all tracks of this type') : (zh ? '每组' : 'per pool')
  const canWithdraw = (nominationType: EntryKind) =>
    event.definition.votingByType?.[nominationType]?.allowWithdrawal ?? shared?.allowWithdrawal ?? false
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
  const ratings = sheets.data?.filter(sheet => shown.has(sheet.candidate.id)) ?? []
  const rubricMissing = scoring && sheets.isSuccess && !event.definition.criteria?.length &&
    !Object.keys(event.definition.criteriaByType ?? {}).length
  const selectedSheet = ratings.find(sheet => sheet.candidate.id === selectedRating)
  const submitted = candidates.data?.filter(candidate => candidate.voted) ?? []
  const locateVote = (candidate: Candidate) => {
    setKind(candidate.nominationType)
    setTrack('')
    setDepartment('')
    setSearch('')
    setCartOpened(false)
    setLocateId(candidate.id)
  }
  useEffect(() => {
    if (!locateId) return
    const card = document.getElementById('award-candidate-' + locateId)
    card?.scrollIntoView?.({ block: 'center' })
    card?.focus({ preventScroll: true })
    setLocateId(null)
  }, [locateId])
  if (query.error) return <Failure error={query.error} locale={locale} retry={() => void query.refetch()} />
  return <>
    <div className="workflow-filter-panel">
      <div className="workflow-filters">
        <div className="workflow-switch" role="group" aria-label={zh ? '提名类型' : 'Nomination type'}>{kinds.map(k =>
          <button type="button" aria-pressed={kind === k} key={k} onClick={() => {
            if (kind !== k) { setKind(k); setTrack(''); setDepartment(''); setExpandedResult(null) }
          }}>{kindLabel(k, locale)}</button>)}</div>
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
    {browse && voteLimit != null && <p className="workflow-voting-rules">
      <strong>{zh ? votingScope + '最多 ' + voteLimit + ' 票。'
        : 'Up to ' + voteLimit + (voteLimit === 1 ? ' vote ' : ' votes ') + votingScope + '.'}
        {!quota && shared?.sameDepartmentLimit != null && (zh ? ' 同部门最多 ' + shared.sameDepartmentLimit + ' 票。' : ' Same-department limit: ' + shared.sameDepartmentLimit + '.')}</strong>
      {' '}
      <strong>{canWithdraw(kind) ? (zh ? '可撤票。' : 'Withdrawal allowed.') : (zh ? '不可撤票。' : 'Withdrawal disabled.')}</strong>
    </p>}
    {!cartOpened && <Failure error={vote.error} locale={locale} />}
    {query.isPending && <p role="status">…</p>}{notice && <p role="status">{notice}</p>}
    {rubricMissing && <p role="status">{zh ? '本活动尚未配置评分标准。已通过的提名可查看，配置评分标准后可提交评分。'
      : 'Scoring criteria are not configured. You can view approved nominations now and submit ratings once the criteria are set.'}</p>}
    {entries && !shown.size && <p>{scoring && !entries.length
      ? (zh ? '暂无已通过审批的提名。' : 'No approved nominations yet.')
      : (zh ? '当前筛选条件下暂无记录。' : 'No entries match these filters.')}</p>}
    {browse && <div className="candidate-grid">{candidates.data?.filter(row => shown.has(row.id)).map(candidate => {
      const limit = voteLimit
      const used = usage.get(poolKey(candidate)) ?? 0
      const allowed = access.canVote && limit != null && (candidate.voted ? canWithdraw(candidate.nominationType) : used < limit)
      return <AwardCandidateCard key={candidate.id} {...props} candidate={candidate} onView={setViewedCandidate}
        recommendationKey={recommendationKey}>
        {access.canVote && limit != null && <p>{zh ? '该票池已用 ' : 'Votes used in this pool: '}{used} / {limit}</p>}
        {access.canVote && <button type="button" className="secondary" aria-pressed={candidate.voted} disabled={!allowed || vote.isPending}
          onClick={() => changeVote(candidate)}>{candidate.voted
          ? (canWithdraw(candidate.nominationType) ? (zh ? '撤票' : 'Withdraw vote') : (zh ? '已投票' : 'Voted'))
          : (zh ? '投票' : 'Vote')}
          {section === 'browse' && event.definition.showVoteTotals && candidate.voteCount != null && ` (${candidate.voteCount})`}
        </button>}
      </AwardCandidateCard>
    })}</div>}
    {section === 'browse' && access.canVote && <VoteCart compact opened={cartOpened} onChange={setCartOpened}
      count={submitted.filter(candidate => candidate.nominationType === kind).length} total={submitted.length} locale={locale}
      triggerLabel={zh ? '我的投票' : undefined} title={zh ? '我的投票' : undefined} closeLabel={zh ? '关闭我的投票' : undefined}>
      <Failure error={vote.error} locale={locale} />
      {candidates.isPending ? <Text role="status">{zh ? '正在加载投票记录…' : 'Loading voting records…'}</Text>
        : submitted.length === 0 ? <Text>{zh ? '暂无投票记录。' : 'No submitted votes yet.'}</Text>
        : submitted.map(candidate => <VoteCartItem key={candidate.id} title={candidate.title}
          metadata={typeTrack(event, candidate.nominationType, candidate.trackId, locale)}
          locateLabel={zh ? `定位 ${candidate.title}` : `Locate ${candidate.title}`} onLocate={() => locateVote(candidate)}>
          <Button type="button" variant="subtle" size="xs" onClick={() => setViewedCandidate(candidate)}>
            {zh ? '查看详情' : 'View details'}
          </Button>
          {canWithdraw(candidate.nominationType) && <Button type="button" variant="light" color="red" size="xs" leftSection={<IconTrash size={15} />}
            aria-label={zh ? `撤销对 ${candidate.title} 的投票` : `Withdraw vote for ${candidate.title}`}
            disabled={vote.isPending} onClick={() => changeVote(candidate)}>{zh ? '撤票' : 'Withdraw vote'}</Button>}
        </VoteCartItem>)}
    </VoteCart>}
    {browse && <CandidateDetailsDialog {...props} candidate={viewedCandidate} onClose={() => setViewedCandidate(null)} />}
    {scoring && <>
      {!!ratings.length && <div className="workflow-table"><table className="workflow-review-list">
        <thead><tr><th scope="col">{zh ? '提名' : 'Nomination'}</th><th scope="col">{zh ? '我的评分' : 'My rating'}</th></tr></thead>
        <tbody>{ratings.map(sheet => <tr key={sheet.candidate.id} className="workflow-review-row">
          <td><button className="textlink workflow-record" type="button" aria-haspopup="dialog"
            onClick={() => setSelectedRating(sheet.candidate.id)}>{sheet.candidate.title}</button>
            <div className="nomination-meta">{typeTrack(event, sheet.candidate.nominationType, sheet.candidate.trackId, locale)}</div>
          </td>
          <td>{sheet.weightedTotal != null ? sheet.weightedTotal.toFixed(2) + ' / 10'
            : sheet.criteria.length ? (zh ? '待评分' : 'Not rated') : (zh ? '缺少评分标准' : 'No scoring criteria')}</td>
        </tr>)}</tbody>
      </table></div>}
      <WorkflowDialog title={selectedSheet?.candidate.title} locale={locale} size="min(70rem, calc(100vw - 2rem))"
        onClose={() => setSelectedRating(null)}>
        {selectedSheet && <ScoreSheet key={JSON.stringify([selectedSheet.candidate.id, selectedSheet.scores, selectedSheet.comment])}
          {...props} sheet={selectedSheet} open={window.open}
          onSaved={() => {
            setNotice((zh ? '评分已保存 · ' : 'Rating saved · ') + selectedSheet.candidate.title)
            setSelectedRating(current => current === selectedSheet.candidate.id ? null : current)
          }} />}
      </WorkflowDialog>
    </>}
    {results && !!shown.size && <div className="workflow-table"><table><thead><tr>
      <th scope="col">{zh ? '名次' : 'Rank'}</th><th scope="col">{zh ? '提名' : 'Nomination'}</th><th scope="col">{zh ? '赛道' : 'Track'}</th>
      {scoredResults && <><th scope="col">{zh ? '平均分' : 'Average score'}</th><th scope="col">{zh ? '评分人数' : 'Evaluations'}</th></>}
      <th scope="col">{zh ? '票数' : 'Votes'}</th>
    </tr></thead><tbody>{totals.data?.filter(row => shown.has(row.id)).map(row => {
      const expanded = scoredResults && expandedResult === row.id
      const detailsId = 'result-details-' + row.id
      return <Fragment key={row.id}>
        <tr><td>{row.rank ?? '—'}</td>
          <td>{scoredResults ? <button type="button" className="textlink workflow-result-toggle" aria-expanded={expanded} aria-controls={expanded ? detailsId : undefined}
            onClick={() => setExpandedResult(expanded ? null : row.id)}>{row.title}{expanded ? <IconChevronUp size={16} /> : <IconChevronDown size={16} />}</button>
            : row.title}</td>
          <td>{typeTrack(event, row.nominationType, row.trackId, locale)}</td>
          {scoredResults && <><td>{row.averageScore?.toFixed(2) ?? '—'}</td><td>{row.scoreCount}</td></>}
          <td>{row.voteCount}</td>
        </tr>
        {expanded && <tr className="workflow-result-details"><td colSpan={6} id={detailsId}>
          <RankingBreakdown {...props} id={row.id} />
        </td></tr>}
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
      <th scope="col">{zh ? '加权总分' : 'Weighted total'}</th>
    </tr></thead>
    <tbody>{evaluations.map(row => <tr key={row.scorerId}>
      <th scope="row">{row.scorerName}</th>
      {criteria.map((_, index) => <td key={index}>{row.scores[index] ?? '—'}</td>)}
      <td>{row.weightedTotal.toFixed(2)}</td>
    </tr>)}</tbody>
  </table></div>
}

function ScoreSheet({ sheet, open, onSaved, ...props }: Props & { sheet: Evaluation; open: boolean; onSaved: () => void }) {
  const { event, locale, userId } = props
  const zh = locale === 'zh'
  const scoreId = useId()
  const [values, setValues] = useState<string[]>(() => sheet.criteria.map((_, i) => String(sheet.scores?.[i] ?? '')))
  const [comment, setComment] = useState(sheet.comment ?? '')
  const cache = useQueryClient()
  const complete = !!values.length && values.every(value => Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 10)
  const weighted = complete ? sheet.criteria.reduce((sum, c, i) => sum + c.weight * Number(values[i]) / 100, 0).toFixed(2) : '—'
  const save = useMutation({ mutationFn: () => awardWorkflow.evaluate(event.slug, sheet.candidate.id, values.map(Number), comment),
    onSuccess: () => { onSaved(); return cache.invalidateQueries({ queryKey: workflowKey(userId, event.slug) }) } })
  const submit = (e: FormEvent) => { e.preventDefault(); if (open && complete && !save.isPending) save.mutate() }
  return <div className="workflow-score-sheet">
    <section className="workflow-score-material" aria-labelledby={scoreId + '-materials'} tabIndex={0}>
      <h3 id={scoreId + '-materials'}>{zh ? '提名详情' : 'Nomination details'}</h3>
      <p className="nomination-meta">{typeTrack(event, sheet.candidate.nominationType, sheet.candidate.trackId, locale)}
        {sheet.candidate.department && ' · ' + sheet.candidate.department}</p>
      <CandidateMaterials {...props} id={sheet.candidate.id} />
    </section>
    <section aria-labelledby={scoreId + '-criteria'}>
      <h3 id={scoreId + '-criteria'}>{zh ? '评分标准' : 'Scoring criteria'}</h3>
      {sheet.criteria.length ? <form onSubmit={submit}>
        <fieldset disabled={!open || save.isPending}>
          {sheet.criteria.map((criterion, index) => {
            const name = zh ? criterion.labelZh || criterion.label : criterion.label
            const description = text(criterion.description, locale).trim()
            const inputId = scoreId + '-' + index
            const helpId = inputId + '-help'
            return <div className="field" key={index}>
              <div className="workflow-score-label">
                <label htmlFor={inputId}>{name} · {criterion.weight}%</label>
                {description && <Popover width={300} position="bottom-start" withArrow withinPortal={false}>
                  <Popover.Target>
                    <ActionIcon type="button" variant="subtle" color="blue" size="sm"
                      aria-label={zh ? `查看${name}说明` : `About ${name}`}>
                      <IconInfoCircle size={16} aria-hidden="true" />
                    </ActionIcon>
                  </Popover.Target>
                  <Popover.Dropdown>
                    <Text component="div" size="sm" className="workflow-score-description">{description}</Text>
                  </Popover.Dropdown>
                </Popover>}
              </div>
              {description && <VisuallyHidden id={helpId}>{description}</VisuallyHidden>}
              <div className="workflow-score-input">
                <input id={inputId} type="number" required min={1} max={10} step={1} value={values[index]}
                  aria-describedby={description ? helpId : undefined}
                  onChange={e => {
                    const value = e.currentTarget.value
                    setValues(current => current.map((old, i) => i === index ? value : old))
                  }}/>
                <span aria-hidden="true">/ 10</span>
              </div>
            </div>
          })}
          <label className="field">{zh ? '评语' : 'Comments'}<textarea rows={2} value={comment} maxLength={3000} onChange={e => setComment(e.target.value)} /></label>
          <p>{zh ? '加权总分' : 'Weighted total'} · {weighted} / 10</p>
          <button className="secondary" disabled={!complete}>{sheet.scores ? (zh ? '更新评分' : 'Update rating') : (zh ? '提交评分' : 'Submit rating')}</button>
        </fieldset>
        <Failure error={save.error} locale={locale}/>
      </form>
        : <p>{zh ? '这条提名尚无适用的评分标准。' : 'No scoring criteria are available for this nomination.'}</p>}
    </section>
  </div>
}

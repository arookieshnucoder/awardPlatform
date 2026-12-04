import type { AwardDefinition, Locale, ScoreCriterion } from '../../services/awardDirectoryService'
import { entryKinds, kindLabel, legacyRubricGroups } from './registrationRules'
import { NominationRequirements } from './NominationRequirements'
import { text } from './awardPresentation'

function weightRatio(criteria: ScoreCriterion[]) {
  const weights = criteria.map(row => row.weight)
  if (weights.length === 1) return weights[0] + '%'
  function gcd(a: number, b: number): number {
    return b === 0 ? a : gcd(b, a % b)
  }
  const divisor = weights.reduce(gcd, 0)
  return weights.map(weight => weight / divisor).join(':')
}

export function AwardRulesPreview({ definition: d, locale }: { definition: AwardDefinition; locale: Locale }) {
  const zh = locale === 'zh'
  const kinds = entryKinds(d.nominationType)
  const historical = legacyRubricGroups(d)
  const rubrics = historical.length ? historical.map(group => group.criteria) : [d.criteria ?? []]
  const ratios = new Set(rubrics.filter(rows => rows.length > 0).map(weightRatio))
  const [ratio] = ratios
  const mixed = ratios.size > 1 || rubrics.some(rows => !rows.length)
  const withdrawal = (allowed: boolean) => allowed ? (zh ? '可撤票' : 'Withdrawal allowed') : (zh ? '不可撤票' : 'Withdrawal disabled')
  return <>
    <NominationRequirements definition={d} locale={locale} />
    {(d.voting || kinds.some(kind => d.votingByType?.[kind])) && <section className="chapter registration-preview">
      <h2>{zh ? '投票规则' : 'Voting rules'}</h2>
      {d.voting && <p>{zh ? '每组最多 ' + d.voting.votesPerPool + ' 票' : 'Up to ' + d.voting.votesPerPool + ' votes per pool'}
        {d.voting.sameDepartmentLimit != null && (zh ? ' · 同部门最多 ' + d.voting.sameDepartmentLimit + ' 票' : ' · Same-department limit ' + d.voting.sameDepartmentLimit)}
        {' · ' + withdrawal(d.voting.allowWithdrawal)}</p>}
      {kinds.map(kind => {
        const quota = d.votingByType?.[kind]
        if (!quota) return null
        const scope = quota.scope === 'track' ? (zh ? '每条赛道' : 'per track') : (zh ? '所有赛道合计' : 'across all tracks')
        return <p key={kind}><b>{kindLabel(kind, locale)}</b> · {zh ? scope + '最多 ' + quota.limit + ' 票' : 'Up to ' + quota.limit + ' votes ' + scope}
          {' · ' + withdrawal(quota.allowWithdrawal)}</p>
      })}
    </section>}
    {d.scoringEnabled !== false && ratio &&
      <section className="chapter registration-preview"><h2>{zh ? '评分标准' : 'Scoring criteria'}</h2>
        <p>{mixed ? (zh ? '权重示例' : 'Example weighting') : (zh ? '评分权重' : 'Weighting')}{' · '}<strong>{ratio}</strong>
          {mixed && (zh ? '（本届历史评分表的权重配置有差异）' : ' (historical scoring forms vary)')}</p>
        {!historical.length && !!d.criteria?.length && <dl className="workflow-answers">{d.criteria.map((row, index) =>
          <div key={index}><dt>{(zh ? row.labelZh || row.label : row.label)} · {row.weight}%</dt>
            {row.description && <dd>{text(row.description, locale)}</dd>}</div>)}</dl>}
      </section>}
  </>
}

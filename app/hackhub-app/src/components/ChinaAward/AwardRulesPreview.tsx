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

export function AwardRulesPreview({ definition: d, locale, owner }: { definition: AwardDefinition; locale: Locale; owner?: boolean }) {
  const zh = locale === 'zh'
  const kinds = entryKinds(d.nominationType)
  const historical = legacyRubricGroups(d)
  const rubrics = historical.length ? historical.map(group => group.criteria) : [d.criteria ?? []]
  const ratios = new Set(rubrics.filter(rows => rows.length > 0).map(weightRatio))
  const [ratio] = ratios
  const mixed = ratios.size > 1 || rubrics.some(rows => !rows.length)
  const voteQuota = (limit: number, scope: 'track' | 'event') => zh
    ? (scope === 'track' ? '每个赛道' : '所有赛道合计') + '最多 ' + limit + ' 票'
    : 'Up to ' + limit + (limit === 1 ? ' vote ' : ' votes ') + (scope === 'track' ? 'per track' : 'across all tracks')
  return <>
    <NominationRequirements definition={d} locale={locale} owner={owner} />
    {(d.voting || kinds.some(kind => d.votingByType?.[kind])) && <section className="chapter registration-preview">
      <h2>{zh ? '投票规则' : 'Voting rules'}</h2>
      {d.voting && <p>{voteQuota(d.voting.votesPerPool, 'track')}</p>}
      {kinds.map(kind => {
        const quota = d.votingByType?.[kind]
        if (!quota) return null
        return <p key={kind}><b>{kindLabel(kind, locale)}</b> · {voteQuota(quota.limit, quota.scope)}</p>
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

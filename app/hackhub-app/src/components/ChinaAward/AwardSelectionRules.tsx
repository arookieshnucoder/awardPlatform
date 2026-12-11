import type { Locale } from '../../services/awardDirectoryService'
import { entryKinds, kindLabel, type LegacyRubricGroup, type RegistrationRules } from './registrationRules'
import { AwardRuleFields } from './AwardRuleFields'
import { text } from './awardPresentation'

export function AwardSelectionRules({ rules, locale, change, scopedVotes, setScopedVotes, legacyRubrics, legacyChoice, selectLegacyRubric,
  showVoteTotals, setShowVoteTotals }: {
  rules: RegistrationRules; locale: Locale; change: (update: Partial<RegistrationRules>) => void
  scopedVotes: boolean; setScopedVotes: (value: boolean) => void
  legacyRubrics: LegacyRubricGroup[]; legacyChoice: string; selectLegacyRubric: (value: string) => void
  showVoteTotals?: boolean; setShowVoteTotals: (value: boolean) => void
}) {
  const zh = locale === 'zh'
  const kinds = entryKinds(rules.nominationType)
  const shared = rules.voting
  const common = { locale, type: rules.nominationType, tracks: rules.tracks, forms: rules.forms,
    onTracksChange: (tracks: RegistrationRules['tracks']) => change({ tracks }),
    onFormsChange: (forms: RegistrationRules['forms']) => change({ forms }) }
  return <>
    <details name="award-registration-section" data-registration-section="voting" className="registration-section"><summary>{zh ? '投票规则' : 'Voting rules'}</summary>
      <label className="field">{zh ? '票额配置方式' : 'Vote allocation'}<select value={scopedVotes ? 'type' : 'shared'} onChange={e => setScopedVotes(e.target.value === 'type')}>
        <option value="shared">{zh ? '所有组共用' : 'Shared across pools'}</option><option value="type">{zh ? '按提名类型' : 'By nomination type'}</option>
      </select></label>
      {scopedVotes ? kinds.map(kind => {
        const quota = rules.votingByType?.[kind]
        const setQuota = (value: typeof quota) => change({ votingByType: { ...rules.votingByType, [kind]: value } })
        return <fieldset key={kind}><legend>{kindLabel(kind, locale)}</legend>
          <label className="field">{zh ? '每人票额' : 'Votes per voter'}<input type="number" min={1} max={200} value={quota?.limit ?? ''}
            onChange={e => setQuota(e.target.value ? { scope: 'track', allowWithdrawal: false, ...quota, limit: Number(e.target.value) } : undefined)} /></label>
          {quota && <><label className="field">{zh ? '票额适用范围' : 'Quota applies to'}<select value={quota.scope} onChange={e => setQuota({ ...quota, scope: e.target.value === 'track' ? 'track' : 'event' })}>
            <option value="track">{zh ? '每条赛道单独计算' : 'Each track separately'}</option><option value="event">{zh ? '本类型所有赛道合计' : 'All tracks of this type combined'}</option>
          </select></label><label><input type="checkbox" checked={quota.allowWithdrawal} onChange={e => setQuota({ ...quota, allowWithdrawal: e.target.checked })} /> {zh ? '允许撤票' : 'Allow withdrawal'}</label></>}
        </fieldset>
      }) : <>
        <div className="form-grid">
          <label className="field">{zh ? '每组票数' : 'Votes per pool'}<input type="number" min={1} max={200} value={shared?.votesPerPool ?? ''}
            onChange={e => change({ voting: e.target.value ? { allowWithdrawal: false, ...shared, votesPerPool: Number(e.target.value) } : undefined })} /></label>
          {shared && <label className="field">{zh ? '本部门票数上限' : 'Same-department limit'}<input type="number" min={0} max={shared.votesPerPool} value={shared.sameDepartmentLimit ?? ''}
            onChange={e => change({ voting: { ...shared, sameDepartmentLimit: e.target.value ? Number(e.target.value) : undefined } })} /></label>}
        </div>
        {shared && <label><input type="checkbox" checked={shared.allowWithdrawal} onChange={e => change({ voting: { ...shared, allowWithdrawal: e.target.checked } })} /> {zh ? '允许撤票' : 'Allow withdrawal'}</label>}
      </>}
      {showVoteTotals !== undefined && <label><input type="checkbox" checked={showVoteTotals}
        onChange={e => setShowVoteTotals(e.target.checked)} /> {zh ? '显示提名票数' : 'Show vote totals'}</label>}
    </details>
    <details name="award-registration-section" data-registration-section="scoring" className="registration-section"><summary>{zh ? '评分规则' : 'Scoring rules'}</summary>
      <label><input type="checkbox" checked={rules.scoringEnabled !== false}
        onChange={e => change({ scoringEnabled: e.target.checked })} /> {zh ? '启用评分（可选）' : 'Enable scoring (optional)'}</label>
      {rules.scoringEnabled !== false && <>
        <p>{zh ? 'HoD 和委员会在所有赛道和提名类型中共用这套评分规则。' : 'HoDs and committee members use the same scoring rules across all tracks and nomination types.'}</p>
        {legacyRubrics.length > 1 && <label className="field">{zh ? '从旧草稿中选择一套标准，或重新定义' : 'Choose a rubric from this draft or start a new one'}
          <select required value={legacyChoice} onChange={e => selectLegacyRubric(e.target.value)}>
            <option value="" disabled>{zh ? '请选择' : 'Choose a rubric'}</option>
            {legacyRubrics.map(({ sources, criteria }, i) => criteria.length > 0 &&
              <option key={i} value={i}>{kindLabel(sources[0].kind, locale)} · {text(sources[0].track.name, locale)}</option>)}
            <option value="new">{zh ? '从空白标准开始' : 'Start with empty criteria'}</option>
          </select>
        </label>}
        {(legacyRubrics.length <= 1 || legacyChoice) &&
          <AwardRuleFields {...common} section="criteria" criteria={rules.criteria ?? []} onCriteriaChange={criteria => change({ criteria })} />}
      </>}
    </details>
  </>
}

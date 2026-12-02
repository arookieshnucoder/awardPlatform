import { getDigitalPioneerTracks } from '../config/digitalPioneer'
import type { AwardVotingRules } from '../services/hackathonService'

export function votingLimitText(rules: AwardVotingRules, type: 'team' | 'individual', language: 'en' | 'zh') {
  const zh = language === 'zh'
  if (type === 'team') {
    const limit = rules.teamPerCategory
    if (rules.digitalPioneer) {
      const total = limit * getDigitalPioneerTracks('team').length
      return zh ? `团队奖项每个赛道最多可投 ${limit} 票，三个赛道合计最多 ${total} 票。`
        : `You may cast up to ${limit} votes in each Team category, for up to ${total} Team votes in total.`
    }
    return zh ? `每个赛道最多可为 ${limit} 个团队提名投票。` : `You may vote for up to ${limit} nominees per category.`
  }
  if (rules.individualScope === 'award') {
    if (rules.digitalPioneer) {
      return zh ? `个人奖项的三个赛道共享同一额度，合计最多可投 ${rules.individualLimit} 票。`
        : `You may cast up to ${rules.individualLimit} Individual votes in total across all three categories.`
    }
    return zh ? `个人奖项的所有赛道共享同一额度，合计最多可投 ${rules.individualLimit} 票。`
      : `You may cast up to ${rules.individualLimit} Individual votes in total across all categories.`
  }
  const limit = rules.departmentLimit
  const quota = zh ? `每个赛道最多可投 ${rules.individualLimit} 张个人票。` : `You may cast up to ${rules.individualLimit} Individual votes per category.`
  if (limit === null) return quota
  return quota + (zh ? `每个赛道可为本部门最多 ${limit} 位候选人、其他部门合计最多 ${limit} 位候选人投票。两类名额分别计算。`
    : ` You may vote for up to ${limit} nominees within your department and up to ${limit} nominees in other departments per category. These two quotas are counted separately.`)
}

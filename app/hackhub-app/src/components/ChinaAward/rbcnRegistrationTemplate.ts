import type { RegistrationRules } from './registrationRules'

export const rbcnTitle = { en: '2026 RBCN Excellent Team Award', zh: '2026 RBCN 卓越团队奖' }

const backgroundPrompt = {
  en: "Please briefly describe the project background, key challenges faced (internal/external), customer pain points, and the team's key objectives.",
  zh: '请简要描述项目背景、面临的主要挑战（内部及外部）、客户痛点，以及团队的主要目标。',
}
const achievementsPrompt = {
  en: 'Please describe the measurable business outcomes achieved in 2026, such as financial figures (sales revenue/EBIT/cost saving), efficiency improvement, customer satisfaction, and strategic importance to the company.',
  zh: '请描述团队在 2026 年取得的可衡量业务成果，例如财务指标（销售收入、息税前利润或成本节省）、效率提升、客户满意度，以及对公司的战略意义。',
}

export function savedRbcnPromptTranslation(help?: string) {
  return [backgroundPrompt, achievementsPrompt].find(prompt => prompt.en === help)?.zh
}

export function createRbcnRegistrationTemplate(): RegistrationRules {
  const tracks: RegistrationRules['tracks'] = [
    {
      id: 'customer', name: { en: 'Customer Values & Win-win', zh: '聚力共赢' },
      description: {
        zh: '1. 团队主动倾听并识别客户/用户深层次痛点与需求的具体过程。\n2. 团队如何通过提供一体化的解决方案，创造真正的组织成长与客户价值共赢。',
        en: '1. The specific process of proactively listening to and identifying the deep pain points and needs of customers/users.\n2. How the team delivered integrated solutions to achieve mutual growth and win-win value.',
      },
    },
    {
      id: 'delivery', name: { en: 'Deliver Mission / Commitment', zh: '使命必达' },
      description: {
        zh: '1. 面对困难和高难度挑战时，团队展现企业家精神并勇于承担合理风险的实际行动。\n2. 面对质量、成本和交付承诺，团队克服困难、保持韧性并实现“说到做到”的具体案例。',
        en: '1. Actual actions demonstrating entrepreneurial spirit and taking reasonable risks when facing high-difficulty challenges.\n2. Concrete cases of overcoming obstacles, maintaining resilience, and strictly delivering on quality, cost, and schedule commitments.',
      },
    },
    {
      id: 'collaboration', name: { en: 'Collaborate to Progress', zh: '协同共进' },
      description: {
        zh: '1. 面对项目瓶颈或跨部门壁垒时，团队主动共享信息、打破壁垒并快速决策的过程。\n2. 团队成员主动支援上下游、共同推动团队整体制胜的合作细节。',
        en: '1. The process of breaking departmental barriers, actively sharing resources, and making swift decisions during bottlenecks.\n2. Collaboration details of team members supporting upstream and downstream peers for collective success.',
      },
    },
    {
      id: 'innovation', name: { en: 'Innovate & Change for Future', zh: '创变未来' },
      description: {
        zh: '1. 团队在价值链中引入新技术、跨领域思维或主动简化流程的创新实践。\n2. 面对不确定性或失败风险时，团队通过快速验证、快速迭代用结果证明创新的实际经历。',
        en: '1. Innovative practices of introducing new technologies, cross-domain thinking, or simplifying workflows across the value chain.\n2. Actual experience of rapid validation and iteration to prove the value of innovation under the risk of failure.',
      },
    },
  ]
  return {
    nominationType: 'team',
    poolMode: 'separate',
    tracks,
    forms: { team: [
      { key: 'team_name', label: 'Team Name', type: 'text', required: true },
      { key: 'team_photo', label: 'Team Photo', type: 'image', required: true },
      { key: 'core_members', label: 'Core Team Members', type: 'members', required: true },
      {
        key: 'background', label: 'Background & Goals (Business situation, customer needs and key challenges)', type: 'richText',
        required: true, maxWords: 300,
        help: backgroundPrompt.en, helpZh: backgroundPrompt.zh,
      },
      {
        key: 'achievements', label: 'Key Achievements & Business Impact (Measurable outcomes, customer value and strategic importance)',
        type: 'richText', required: true, maxWords: 500,
        help: achievementsPrompt.en, helpZh: achievementsPrompt.zh,
      },
      {
        key: 'values', label: 'Values in Action (Concrete cases demonstrating the core culture and behavior guidelines of the selected track)',
        type: 'richText', required: true, maxWords: 500, useTrackDescription: true,
        guidanceByTrack: Object.fromEntries(tracks.map(({ id, name, description }) => [id, {
          labelSuffix: name.en, labelSuffixZh: name.zh, help: description?.en, helpZh: description?.zh,
        }])),
      },
      {
        key: 'recommendation', label: 'One-sentence Recommendation', type: 'text', required: true, maxWords: 100,
        help: 'Please summarize the most outstanding highlights of this team in one sentence.',
      },
      { key: 'attachment', label: 'Supporting Attachment', type: 'attachment', required: false, maxFileMiB: 20, allowArchives: false },
    ] },
  }
}

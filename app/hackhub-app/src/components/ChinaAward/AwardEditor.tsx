import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { awardDirectory, type AssetPurpose, type AwardDefinition, type AwardEvent, type Locale, type NominationType, type Stage } from '../../services/awardDirectoryService'
import { directoryPath, overviewPath, stages, text } from './awardPresentation'
import { AwardRuleFields } from './AwardRuleFields'
import { AwardSelectionRules } from './AwardSelectionRules'
import { PrizePhotosInput, type PrizePhoto } from './PrizePhotosInput'
import { createBdRegistrationTemplate } from './bdRegistrationTemplate'
import { createRbcnRegistrationTemplate, rbcnTitle } from './rbcnRegistrationTemplate'
import rbcnImage from './assets/rbcn.jpg'
import { blankRules, legacyRubricGroups, prepareRules, RegistrationIssue, type RegistrationRules } from './registrationRules'

const stageIds = Object.keys(stages) as Stage[]
const organizedPath = directoryPath + '/organized'

function setup(rules: RegistrationRules) {
  return { rules, scopedVotes: Object.keys(rules.votingByType ?? {}).length > 0 }
}

function localDate(value?: string) {
  if (!value) return ''
  return new Date(Date.parse(value) + 8 * 60 * 60 * 1000).toISOString().slice(0, 16)
}

const imagePurposes = ['cover', 'background'] as const
type HeaderImagePurpose = typeof imagePurposes[number]
type Template = 'bd' | 'rbcn' | 'blank' | 'saved'

function EventImageInput({ purpose, label, currentUrl, onSelect, zh }: {
  purpose: AssetPurpose; label: string; currentUrl?: string | null; onSelect: (file?: File) => void; zh: boolean
}) {
  const [preview, setPreview] = useState('')
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])
  return <div>
    <label className="field">{label}<input name={purpose} type="file" accept="image/jpeg,image/png,image/webp" onChange={e => {
      const file = e.currentTarget.files?.[0]
      const invalid = file && (file.size === 0 || file.size > 10 * 1024 * 1024)
      e.currentTarget.setCustomValidity(invalid ? (zh ? '请选择不超过 10 MB 的非空图片。' : 'Choose a non-empty image of up to 10 MB.') : '')
      setPreview(file && !invalid ? URL.createObjectURL(file) : '')
      onSelect(file)
    }} /></label>
    {(preview || currentUrl) && <img className="award-image-preview" src={preview || currentUrl || undefined}
      alt={label + (zh ? '预览' : ' preview')} />}
  </div>
}

function reveal(element: HTMLElement) {
  let group = element.closest('details')
  while (group) {
    group.open = true
    group = group.parentElement?.closest('details') ?? null
  }
}

type RegistrationField = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

function isMissing(field: RegistrationField) {
  return field.validity.valueMissing || (field.required && field.type === 'text' && !field.value.trim())
}

function isInvalid(field: RegistrationField) {
  return field.willValidate && (!field.validity.valid || isMissing(field))
}

function remainingInvalidFields(fields: RegistrationField[]) {
  const remaining = fields.filter(field => field.isConnected && isInvalid(field))
  return remaining.length === fields.length ? fields : remaining
}

function registrationFieldLabel(field: RegistrationField) {
  const label = field.labels?.[0]?.cloneNode(true) as HTMLLabelElement | undefined
  label?.querySelectorAll('input, select, textarea, [aria-hidden="true"]').forEach(node => node.remove())
  const section = field.closest('.registration-section')?.querySelector(':scope > summary')?.textContent
  const row = field.closest('details.award-rule-row')?.querySelector(':scope > summary')?.textContent
    ?? field.closest('fieldset')?.querySelector(':scope > legend')?.textContent
  return [section, row, label?.textContent?.trim() || field.name].filter(Boolean).join(' · ')
}

function focusRegistrationField(field: HTMLElement) {
  reveal(field)
  field.focus()
}

export function AwardEditor({ event: initialEvent, locale, userId, creatorEmail }: {
  event?: AwardEvent; locale: Locale; userId: string; creatorEmail: string
}) {
  // Save against the version the organiser started editing, even after a background refetch.
  const [event, setEvent] = useState(initialEvent)
  const [imageFiles, setImageFiles] = useState<Partial<Record<HeaderImagePurpose, File>>>({})
  const [prizePhotos, setPrizePhotos] = useState<PrizePhoto[]>(() => (initialEvent?.definition.prizeImageIds ?? [])
    .map((id, index) => ({ id, url: initialEvent?.prizeImageUrls?.[index] })))
  const [roster, setRoster] = useState<File>()
  const [votingRoster, setVotingRoster] = useState<File>()
  const [invalidFields, setInvalidFields] = useState<RegistrationField[]>([])
  const rosterInput = useRef<HTMLInputElement>(null)
  const votingRosterInput = useRef<HTMLInputElement>(null)
  const clearRosterSelection = () => {
    if (rosterInput.current) rosterInput.current.value = ''
    setRoster(undefined)
  }
  const clearVotingRosterSelection = () => {
    if (votingRosterInput.current) votingRosterInput.current.value = ''
    setVotingRoster(undefined)
  }
  const uploaded = useRef<Partial<Record<HeaderImagePurpose, { file: File; id: string }>>>({})
  const uploadedPrizes = useRef(new WeakMap<File, string>())
  const presetImage = useRef<File | undefined>(undefined)
  const dialog = useRef<HTMLDialogElement>(null)
  const { hash } = useLocation()
  const navigate = useNavigate()
  const cache = useQueryClient()
  const zh = locale === 'zh'
  const d = event?.definition
  const separateVotingRoster = !initialEvent || initialEvent.definition.separateVotingRoster === true
  const [showVoteTotals, setShowVoteTotals] = useState(initialEvent ? initialEvent.definition.showVoteTotals : false)
  const [template, setTemplate] = useState<Template>(event ? 'saved' : 'bd')
  const [legacyRubrics] = useState(() => initialEvent ? legacyRubricGroups(initialEvent.definition) : [])
  const [legacyChoice, setLegacyChoice] = useState('')
  const [setups, setSetups] = useState(() => ({
    bd: setup({ ...createBdRegistrationTemplate(), scoringEnabled: true }),
    rbcn: setup({ ...createRbcnRegistrationTemplate(), scoringEnabled: true }), blank: setup(blankRules()),
    saved: setup(d ? { ...d, criteria: legacyRubrics.length === 1 ? legacyRubrics[0].criteria : d.criteria } : blankRules()),
  }))
  const current = setups[template]
  const { rules, scopedVotes } = current
  const scoringEnabled = rules.scoringEnabled !== false
  const type = rules.nominationType
  const change = (update: Partial<RegistrationRules>) =>
    setSetups(prev => ({ ...prev, [template]: { ...prev[template], rules: { ...prev[template].rules, ...update } } }))
  const setScopedVotes = (value: boolean) =>
    setSetups(prev => ({ ...prev, [template]: { ...prev[template], scopedVotes: value } }))
  const selectLegacyRubric = (value: string) => {
    setLegacyChoice(value)
    change({ criteria: value === 'new' ? [] : legacyRubrics[Number(value)].criteria })
  }
  const controls = { locale, type, tracks: rules.tracks, forms: rules.forms, criteria: rules.criteria ?? [],
    onTracksChange: (tracks: RegistrationRules['tracks']) => change({ tracks }), onFormsChange: (forms: RegistrationRules['forms']) => change({ forms }),
    onCriteriaChange: (criteria: NonNullable<RegistrationRules['criteria']>) => change({ criteria }) }
  const [title, setTitle] = useState(d?.title.en ?? '')
  const [chineseTitle, setChineseTitle] = useState(d?.title.zh ?? '')
  const [organizer, setOrganizer] = useState(d?.organizer ?? '')
  const selectTemplate = (next: Template) => {
    setTemplate(next)
    setTitle(value => !value || value === rbcnTitle.en ? (next === 'rbcn' ? rbcnTitle.en : '') : value)
    setChineseTitle(value => !value || value === rbcnTitle.zh ? (next === 'rbcn' ? rbcnTitle.zh : '') : value)
    setOrganizer(value => !value || value === 'RBCN' ? (next === 'rbcn' ? 'RBCN' : '') : value)
  }
  const [customSlug, setCustomSlug] = useState<string | null>(event?.slug ?? null)
  const slug = event?.slug ?? customSlug ?? title.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').slice(0, 63).replace(/^-|-$/g, '')
  useEffect(() => {
    setInvalidFields(remainingInvalidFields)
  }, [slug, rules, scopedVotes, legacyChoice])

  const save = useMutation({
    mutationFn: async (data: FormData) => {
      const read = (key: string) => String(data.get(key) ?? '').trim()
      const translated = (key: string) => ({ en: read(key), zh: read(key + '-zh') || undefined })
      const optional = (key: string) => {
        const value = translated(key)
        if (value.zh && !value.en) {
          const names: Record<string, string> = { summary: '目录摘要', description: '活动介绍', rules: '参评规则', prizes: '奖品' }
          throw new RegistrationIssue(key === 'prizes' ? 'prizes' : 'content',
            zh ? names[key] + '：请补充英文内容。' : 'Provide the English version of ' + key + '.')
        }
        return value.en ? value : undefined
      }
      if (scoringEnabled && legacyRubrics.length > 1 && !legacyChoice) throw new RegistrationIssue('scoring',
        zh ? '请选择本活动统一使用的评分标准。' : 'Choose the scoring criteria for this event.')
      const windows: AwardDefinition['windows'] = {}
      for (const stage of stageIds) {
        const opens = read(stage + '-opens')
        const closes = read(stage + '-closes')
        if (!opens && !closes) continue
        if (!opens || !closes || opens >= closes) throw new RegistrationIssue('timeline', text(stages[stage], locale) + (zh ? '：请完整填写时间，截止时间须晚于开始时间。' : ': enter an opening time earlier than the deadline.'))
        const previous = d?.windows[stage]
        windows[stage] = { opensAt: previous && opens === localDate(previous.opensAt) ? previous.opensAt : opens + ':00+08:00',
          closesAt: previous && closes === localDate(previous.closesAt) ? previous.closesAt : closes + ':00+08:00' }
      }
      const coordinatorEmail = read('coordinator-email') || undefined
      const departmentEmail = read('department-email') || undefined
      const definition: AwardDefinition = {
        ...prepareRules({ ...rules, voting: scopedVotes ? undefined : rules.voting, votingByType: scopedVotes ? rules.votingByType : undefined }, locale, d?.tracks),
        showVoteTotals,
        title: translated('title'), organizer: read('organizer'), summary: optional('summary'), description: optional('description'),
        rules: optional('rules'), prizes: optional('prizes'), timezone: d?.timezone ?? 'Asia/Shanghai', windows,
        coverImageId: d?.coverImageId, backgroundImageId: d?.backgroundImageId,
        separateVotingRoster: separateVotingRoster || undefined,
        contacts: coordinatorEmail || departmentEmail ? { coordinatorEmail, departmentEmail } : undefined,
      }
      for (const file of [roster, votingRoster]) {
        if (file && (!/\.xlsx$/i.test(file.name) || !file.size || file.size > 5 * 1024 * 1024))
          throw new RegistrationIssue('roster', zh ? '每份名单必须是非空且不超过 5 MiB 的 .xlsx。' : 'Each roster must be a non-empty .xlsx file of up to 5 MiB.')
      }
      if (template === 'rbcn' && !initialEvent && (!imageFiles.cover || !imageFiles.background) && !presetImage.current) {
        const response = await fetch(rbcnImage)
        if (!response.ok) throw new Error(zh ? '无法读取 RBCN 模板图片。' : 'Could not load the RBCN template image.')
        presetImage.current = new File([await response.blob()], 'rbcn-team-award.jpg', { type: 'image/jpeg' })
      }
      const defaultImage = template === 'rbcn' && !initialEvent ? presetImage.current : undefined
      const draft = event ?? await (votingRoster ? awardDirectory.create(slug, definition, roster, votingRoster)
        : awardDirectory.create(slug, definition, roster))
      if (!event) {
        if (!imageFiles.cover && !imageFiles.background && !defaultImage && !prizePhotos.length) return draft
        // Uploads belong to a saved draft. Keep its version if an upload or the subsequent save needs a retry.
        setEvent(draft)
        clearRosterSelection()
        clearVotingRosterSelection()
        void cache.invalidateQueries({ queryKey: ['award-directory', userId, 'organized'] })
      }
      const withImages = { ...definition }
      for (const purpose of imagePurposes) {
        const file = imageFiles[purpose] ?? defaultImage
        if (!file) continue
        let asset = uploaded.current[purpose]
        if (asset?.file !== file) {
          const { id } = await awardDirectory.image(draft.slug, purpose, file)
          asset = { file, id }
          uploaded.current[purpose] = asset
        }
        withImages[purpose === 'cover' ? 'coverImageId' : 'backgroundImageId'] = asset.id
      }
      const prizeImageIds: string[] = []
      for (const photo of prizePhotos) {
        if ('id' in photo) {
          prizeImageIds.push(photo.id)
          continue
        }
        let id = uploadedPrizes.current.get(photo.file)
        if (!id) {
          const result = await awardDirectory.image(draft.slug, 'prize', photo.file)
          id = result.id
          uploadedPrizes.current.set(photo.file, id)
        }
        prizeImageIds.push(id)
      }
      if (prizeImageIds.length) withImages.prizeImageIds = prizeImageIds
      if (event && votingRoster) return awardDirectory.save(draft.slug, draft.version, withImages, roster, votingRoster)
      if (event && roster) return awardDirectory.save(draft.slug, draft.version, withImages, roster)
      return awardDirectory.save(draft.slug, draft.version, withImages)
    },
    onError: (error) => {
      if (!(error instanceof RegistrationIssue)) return
      const section = dialog.current?.querySelector<HTMLDetailsElement>(`[data-registration-section="${error.section}"]`)
      if (section) { reveal(section); section.querySelector('summary')?.focus() }
    },
    onSuccess: (saved) => {
      cache.setQueryData(['award-directory', userId, 'event', saved.slug], saved)
      void cache.invalidateQueries({ queryKey: ['award-directory', userId] })
      if (roster || votingRoster) void cache.invalidateQueries({ queryKey: ['award-workflow'], predicate: q => q.queryKey[2] === saved.slug })
      navigate(overviewPath(saved))
    },
  })

  useEffect(() => {
    const active = dialog.current
    active?.showModal()
    return () => active?.close()
  }, [])
  useEffect(() => {
    if (hash !== '#timeline' && hash !== '#scoring' && hash !== '#voting') return
    const section = dialog.current?.querySelector<HTMLDetailsElement>(`[data-registration-section="${hash.slice(1)}"]`)
    if (!section) return
    section.open = true
    const firstField = section.querySelector<HTMLElement>('select:required') ?? section.querySelector<HTMLElement>('input, select, button')
    firstField?.focus()
  }, [hash])

  const submit = (submission: FormEvent<HTMLFormElement>) => {
    submission.preventDefault()
    if (save.isPending) return
    const form = submission.currentTarget
    const fields = Array.from(form.querySelectorAll<RegistrationField>('input, select, textarea')).filter(isInvalid)
    setInvalidFields(fields)
    if (fields.length) {
      save.reset()
      focusRegistrationField(fields[0])
      return
    }
    save.mutate(new FormData(form))
  }
  const clearEditedIssue = (target: EventTarget | null) => {
    if (invalidFields.length) setInvalidFields(remainingInvalidFields)
    if (save.error instanceof RegistrationIssue && target instanceof Element &&
      target.closest(`[data-registration-section="${save.error.section}"]`)) save.reset()
  }

  return <dialog ref={dialog} className="creator" aria-labelledby="create-title" onCancel={e => e.preventDefault()}>
    <div className="modal-main">
      <h2 id="create-title">{event ? (zh ? '编辑活动草稿' : 'Edit event draft') : (zh ? '创建活动' : 'Create an event')}</h2>
      <p className="modal-intro">{zh ? '保存后可预览并继续编辑。发布前请设置本届提名时间。' : 'Save a draft to preview and edit it. Set this event’s nomination dates before publishing.'}</p>
      <form className="event-form" noValidate onSubmit={submit} onChangeCapture={e => clearEditedIssue(e.target)}
        onClickCapture={e => { if (e.target instanceof Element) clearEditedIssue(e.target.closest('button[type="button"]')) }}>
        <fieldset className="registration-inputs" disabled={save.isPending} aria-label={zh ? '活动设置' : 'Event settings'}>
        {!event && <label className="field registration-template">{zh ? '注册模板' : 'Registration template'}
          <select value={template} onChange={e => selectTemplate(e.target.value as Template)}>
            <option value="bd">BD Digital Pioneer Award</option>
            <option value="rbcn">{rbcnTitle.en}</option>
            <option value="blank">{zh ? '空白活动' : 'Blank event'}</option>
          </select>
        </label>}
        <div className="form-grid">
          <label className="field">{zh ? '活动名称（英文）' : 'Event name'}<input name="title" required maxLength={160} value={title} onChange={e => setTitle(e.target.value)} /></label>
          <label className="field">{zh ? '活动名称（中文）' : 'Chinese event name'}<input name="title-zh" maxLength={160} value={chineseTitle} onChange={e => setChineseTitle(e.target.value)} /></label>
          <label className="field">{zh ? '主办方' : 'Organiser'}<input name="organizer" required maxLength={100} value={organizer} onChange={e => setOrganizer(e.target.value)} /></label>
          <label className="field">{zh ? '活动短链接' : 'Event URL slug'}<input name="slug" required readOnly={!!event} maxLength={63}
            autoCapitalize="none" pattern="[a-z0-9]+(?:-[a-z0-9]+)*" value={slug} onChange={e => setCustomSlug(e.target.value)} placeholder="sample-award-2026" /></label>
        </div>
        <div className="form-grid">
          <label className="field">{zh ? '提名类型' : 'Nomination type'}<select name="type" value={type} onChange={(e) => change({ nominationType: e.target.value as NominationType })}>
            <option value="team">{zh ? '团队' : 'Team'}</option><option value="individual">{zh ? '个人' : 'Individual'}</option><option value="both">{zh ? '个人和团队' : 'Individual & team'}</option>
          </select></label>
          {type === 'both' && <label className="field">{zh ? '评选分组' : 'Award pools'}<select name="pool" value={rules.poolMode} onChange={e => change({ poolMode: e.target.value === 'combined' ? 'combined' : 'separate' })}>
            <option value="separate">{zh ? '分开评选' : 'Separate'}</option><option value="combined">{zh ? '合并评选' : 'Combined'}</option>
          </select></label>}
        </div>
        <fieldset><legend>{zh ? '活动图片' : 'Event images'}</legend><div className="form-grid">
          {imagePurposes.map(purpose => <EventImageInput key={purpose} purpose={purpose} zh={zh}
            label={purpose === 'cover' ? (zh ? '活动卡片封面' : 'Event card cover') : (zh ? '首页轮播背景图' : 'Homepage carousel background')}
            currentUrl={(purpose === 'cover' ? event?.coverUrl : event?.backgroundUrl) || (template === 'rbcn' ? rbcnImage : undefined)}
            onSelect={file => setImageFiles(prev => ({ ...prev, [purpose]: file }))} />)}
        </div></fieldset>
        <details name="award-registration-section" data-registration-section="tracks" className="registration-section"><summary>{zh ? '奖项赛道' : 'Award tracks'} · {rules.tracks.length}</summary>
          <label><input type="checkbox" checked={rules.allowMultipleNominations === true}
            onChange={e => change({ allowMultipleNominations: e.target.checked })} />
            {' '}{zh ? '允许提交多个提名' : 'Allow multiple nominations per person'}</label>
          <p>{zh ? '关闭时，每人最多提交一条团队提名和一条个人提名。开启后，不限制每人提交的提名数量。'
            : 'By default, each person can submit one team nomination and one individual nomination. Enable this option to remove that limit.'}</p>
          <AwardRuleFields {...controls} section="tracks" />
        </details>
        <details name="award-registration-section" data-registration-section="forms" className="registration-section"><summary>{zh ? '提名表单' : 'Nomination forms'}</summary><AwardRuleFields {...controls} section="forms" /></details>
        <details name="award-registration-section" data-registration-section="content" className="registration-section"><summary>{zh ? '活动介绍' : 'Event Introduction'}</summary>
        <div className="form-grid">{(['summary', 'description', 'rules'] as const).map((key, index) => {
          const label = ['Directory summary', 'Award introduction', 'Award rules and eligibility'][index]
          const labelZh = ['目录摘要', '活动介绍', '评选规则与参评资格'][index]
          return <div key={key}>
            <label className="field">{zh ? labelZh + '（英文）' : label}<textarea name={key} maxLength={5000} rows={2} defaultValue={d?.[key]?.en} /></label>
            <label className="field">{zh ? labelZh + '（中文）' : label + ' in Chinese'}<textarea name={key + '-zh'} maxLength={5000} rows={2} defaultValue={d?.[key]?.zh} /></label>
          </div>
        })}</div></details>
        <details name="award-registration-section" data-registration-section="prizes" className="registration-section">
          <summary>{zh ? '奖品（选填）' : 'Prizes (Optional)'}</summary>
          <div className="form-grid">
            <label className="field">{zh ? '奖品说明（中文）' : 'Prize description (Chinese)'}
              <textarea name="prizes-zh" maxLength={5000} rows={3} defaultValue={d?.prizes?.zh} />
            </label>
            <label className="field">{zh ? '奖品说明（英文）' : 'Prize description (English)'}
              <textarea name="prizes" maxLength={5000} rows={3} defaultValue={d?.prizes?.en} />
            </label>
          </div>
          <PrizePhotosInput photos={prizePhotos} onChange={setPrizePhotos} zh={zh} />
        </details>
        <details name="award-registration-section" data-registration-section="timeline" className="registration-section"><summary>{zh ? '阶段时间（北京时间）' : 'Timeline · Beijing time'}</summary>
          {stageIds.map((stage) => <fieldset key={stage} hidden={stage === 'scoring' && !scoringEnabled}
            disabled={stage === 'scoring' && !scoringEnabled}><legend>{text(stages[stage], locale)}</legend><div className="form-grid">
            <label className="field">{zh ? '开始' : 'Opens'}<input type="datetime-local" name={stage + '-opens'} defaultValue={localDate(d?.windows[stage]?.opensAt)} /></label>
            <label className="field">{zh ? '截止' : 'Deadline'}<input type="datetime-local" name={stage + '-closes'} defaultValue={localDate(d?.windows[stage]?.closesAt)} /></label>
          </div></fieldset>)}
        </details>
        <AwardSelectionRules {...{ rules, locale, change, scopedVotes, setScopedVotes, legacyRubrics, legacyChoice, selectLegacyRubric, showVoteTotals, setShowVoteTotals }} />
        <details name="award-registration-section" data-registration-section="roster" className="registration-section">
          <summary>{separateVotingRoster ? (zh ? '活动权限名单' : 'Permission rosters') : (zh ? '员工与 HoD 名单' : 'Employee and HoD roster')}</summary>
          {event && <p>{zh ? '上传新文件会替换本届对应的名单。' : 'Each upload replaces its matching roster for this event.'}</p>}
          <div className={separateVotingRoster ? 'form-grid' : undefined}><div>
          {separateVotingRoster && <h3>{zh ? '员工与 HoD 名单' : 'Employee and HoD roster'}</h3>}
          <p id="roster-hint">{zh
            ? '下载模板，在第一个工作表填写员工工号、姓名、部门、SSO 邮箱，以及审批经理的 NT 和姓名。'
            : 'On the first sheet, enter each employee’s personnel number, name, department and SSO email, plus their disciplinary manager’s NT account and name.'}
            {separateVotingRoster && (zh ? ' 员工名单授予提名权限，HoD 名单授予审批权限。' : ' This roster grants employee nomination and HoD approval permissions.')}</p>
          <a className="textlink" href="/templates/award-employee-roster.xlsx" download>
            {zh ? '下载员工与 HoD 名单模板（.xlsx）' : 'Download the employee and HoD roster template (.xlsx)'}
          </a>
          <label className="field">{zh ? '员工名单（.xlsx，选填，最多 5 MiB）' : 'Employee roster (.xlsx, optional, up to 5 MiB)'}
            <input type="file" ref={rosterInput} accept=".xlsx" aria-describedby="roster-hint"
              onChange={e => setRoster(e.currentTarget.files?.[0])} />
          </label>
          {roster && <button type="button" className="quiet" onClick={clearRosterSelection}>
            {zh ? '清除所选文件' : 'Clear selected file'}</button>}
          </div>{separateVotingRoster && <div>
            <h3>{zh ? '投票与评分名单' : 'Voting and scoring roster'}</h3>
            <p id="voting-roster-hint">{zh
              ? '优先匹配企业 SSO 的 NT，匹配不到时使用 SSO 邮箱。名单用于授予投票权限以及已开启的评分权限。1-HoD 投一票计一票，2-LUN Representative 投一票计两票。兼任取较高权重。'
              : 'Match the verified SSO NT first, then the verified SSO email if no NT matches. This roster grants voting and, when enabled, scoring. A 1-HoD ballot counts once and a 2-LUN Representative ballot twice. The higher weight applies to dual roles.'}</p>
            <a className="textlink" href="/templates/award-voting-roster.xlsx" download>
              {zh ? '下载投票与评分名单模板（.xlsx）' : 'Download the voting and scoring roster template (.xlsx)'}
            </a>
            <label className="field">{zh ? '投票与评分名单（.xlsx，选填，最多 5 MiB）' : 'Voting and scoring roster (.xlsx, optional, up to 5 MiB)'}
              <input type="file" ref={votingRosterInput} accept=".xlsx" aria-describedby="voting-roster-hint"
                onChange={e => setVotingRoster(e.currentTarget.files?.[0])} />
            </label>
            {votingRoster && <button type="button" className="quiet" onClick={clearVotingRosterSelection}>
              {zh ? '清除投票名单文件' : 'Clear selected voting roster'}</button>}
          </div>}</div>
        </details>
        <details name="award-registration-section" className="registration-section">
          <summary>{zh ? '活动联系人' : 'Event Contacts'}</summary>
          <div className="form-grid">
            <label className="field">{zh ? '活动负责人邮箱' : 'Award Event Coordinator Email'}
              <input name="coordinator-email" type="email" maxLength={320}
                defaultValue={initialEvent ? d?.contacts?.coordinatorEmail ?? '' : creatorEmail} />
            </label>
            <label className="field">{zh ? '部门邮箱' : 'Department Email'}
              <input name="department-email" type="email" maxLength={320} defaultValue={d?.contacts?.departmentEmail ?? ''} />
            </label>
          </div>
        </details>
        </fieldset>
        <div className="form-actions">
          {invalidFields.length > 0 && <div className="registration-errors form-error" role="alert">
            <strong>{zh ? '请检查以下项目后再保存草稿。' : 'Check these fields before saving your draft.'}</strong>
            <ul>{invalidFields.map((field, index) => <li key={field.id || field.name || index}>
              <button type="button" className="textlink" onClick={() => focusRegistrationField(field)}>{registrationFieldLabel(field)}</button>
              {' — '}{isMissing(field) ? (zh ? '必填' : 'Required') : field.validationMessage}
            </li>)}</ul>
          </div>}
          {save.error && <div className="registration-errors form-error" role="alert">
            <strong>{save.error instanceof RegistrationIssue
              ? (zh ? '请修正以下设置后再保存。' : 'Correct this setting before saving.')
              : (zh ? '保存失败，填写内容已保留。' : 'Saving failed. Your entries are still in the form.')}</strong>
            <p>{save.error.message}</p>
          </div>}
          {!save.isPending && <Link className="quiet" to={organizedPath}>{zh ? '取消' : 'Cancel'}</Link>}
          <button type="submit" className="secondary" disabled={save.isPending}>{save.isPending ? (zh ? '正在保存…' : 'Saving…') : (zh ? '保存草稿并预览' : 'Save draft and preview')} →</button>
        </div>
      </form>
    </div>
  </dialog>
}

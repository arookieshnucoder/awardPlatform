import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { awardDirectory, type AwardDefinition, type AwardEvent, type AwardField, type Locale, type NominationType, type Stage } from '../../services/awardDirectoryService'
import { directoryPath, overviewPath, stages, text } from './awardPresentation'

const stageIds = Object.keys(stages) as Stage[]
const fields = ['text', 'richText', 'members', 'select', 'image', 'attachment'] as const
const nominationTypes = ['team', 'individual'] as const
const organizedPath = directoryPath + '/organized'

function localDate(value?: string) {
  if (!value) return ''
  return new Date(Date.parse(value) + 8 * 60 * 60 * 1000).toISOString().slice(0, 16)
}

function nonemptyLines(value: string) {
  return value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
}

function createField(line: string): AwardField {
  const [key, label, type, required, maxWords, options] = line.split('|').map((part) => part.trim())
  const kind = fields.find((value) => value === type)
  if (!key || !label || !kind) throw new Error('Use Key | Label | Type for each form field.')
  return { key, label, type: kind, required: required === 'yes', maxWords: maxWords ? Number(maxWords) : undefined,
    options: options ? options.split(',').map((option) => option.trim()).filter(Boolean) : undefined }
}

function formDefinition(data: FormData, event?: AwardEvent): AwardDefinition {
  const read = (key: string) => String(data.get(key) ?? '').trim()
  const translated = (key: string) => ({ en: read(key), zh: read(key + '-zh') || undefined })
  const optional = (key: string) => read(key) ? translated(key) : undefined
  const nominationType = read('type') as NominationType
  const trackNames = new Set<string>()
  const tracks = nonemptyLines(read('tracks')).map((line) => {
    const [en, zh] = line.split('|', 2).map((value) => value.trim())
    if (!en || trackNames.has(en.toLocaleLowerCase())) throw new Error('Each track needs a distinct English name.')
    trackNames.add(en.toLocaleLowerCase())
    const previous = event?.definition.tracks.find((track) => track.name.en === en)
    return { id: previous?.id ?? `track-${crypto.randomUUID()}`, name: { en, zh }, description: previous?.description }
  })
  const windows: AwardDefinition['windows'] = {}
  for (const stage of stageIds) {
    const opens = read(stage + '-opens')
    const closes = read(stage + '-closes')
    if (!opens && !closes) continue
    if (!opens || !closes || opens >= closes) throw new Error(`${stages[stage].en}: enter an opening time earlier than the deadline.`)
    windows[stage] = { opensAt: opens + ':00+08:00', closesAt: closes + ':00+08:00' }
  }
  const forms: AwardDefinition['forms'] = {}
  for (const type of nominationTypes) {
    if (type !== nominationType && nominationType !== 'both') continue
    const lines = nonemptyLines(read('form-' + type))
    if (lines.length) forms[type] = lines.map(createField)
  }
  const votes = read('votes')
  const department = read('department-limit')
  return {
    title: translated('title'), organizer: read('organizer'), summary: optional('summary'), description: optional('description'),
    rules: optional('rules'), prizes: optional('prizes'), nominationType, tracks, timezone: 'Asia/Shanghai',
    poolMode: nominationType === 'both' && read('pool') === 'combined' ? 'combined' : 'separate', windows, forms,
    voting: votes ? { votesPerPool: Number(votes), allowWithdrawal: data.has('withdrawal'),
      sameDepartmentLimit: department ? Number(department) : undefined } : undefined,
    criteria: nonemptyLines(read('criteria')).map((line) => {
      const [label, weight] = line.split('|').map((value) => value.trim())
      return { label, weight: Number(weight) }
    }),
    coverImageId: event?.definition.coverImageId, backgroundImageId: event?.definition.backgroundImageId,
  }
}

function file(data: FormData, name: string) {
  const value = data.get(name)
  return value instanceof File && value.size > 0 ? value : undefined
}

export function AwardEditor({ event, locale, userId }: { event?: AwardEvent; locale: Locale; userId: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const navigate = useNavigate()
  const cache = useQueryClient()
  const zh = locale === 'zh'
  const d = event?.definition
  const [type, setType] = useState<NominationType>(d?.nominationType ?? 'team')
  const save = useMutation({
    mutationFn: async (data: FormData) => {
      const definition = formDefinition(data, event)
      if (!event) return awardDirectory.create(String(data.get('slug') ?? '').trim(), definition)
      const cover = file(data, 'cover')
      const background = file(data, 'background')
      if (cover) definition.coverImageId = (await awardDirectory.image(event.slug, 'cover', cover)).id
      if (background) definition.backgroundImageId = (await awardDirectory.image(event.slug, 'background', background)).id
      return awardDirectory.save(event.slug, event.version, definition)
    },
    onSuccess: (saved) => {
      cache.setQueryData(['award-directory', userId, 'event', saved.slug], saved)
      void cache.invalidateQueries({ queryKey: ['award-directory', userId] })
      navigate(overviewPath(saved))
    },
  })

  useEffect(() => {
    const active = dialog.current
    active?.showModal()
    return () => active?.close()
  }, [])

  const submit = (submission: FormEvent<HTMLFormElement>) => {
    submission.preventDefault()
    if (!save.isPending) save.mutate(new FormData(submission.currentTarget))
  }

  return <dialog ref={dialog} className="creator" aria-labelledby="create-title" onCancel={(e) => {
    e.preventDefault()
    if (!save.isPending) navigate(organizedPath)
  }}>
    <div className="modal-main">
      <h2 id="create-title">{event ? (zh ? '编辑活动草稿' : 'Edit event draft') : (zh ? '创建活动' : 'Create an event')}</h2>
      <p className="modal-intro">{zh ? '先保存草稿，再预览活动概览。' : 'Save a draft and preview the event overview.'}</p>
      <form className="event-form" onSubmit={submit}>
        <div className="form-grid">
          <label className="field">{zh ? '活动名称（英文）' : 'Event name'}<input name="title" required maxLength={160} defaultValue={d?.title.en} /></label>
          <label className="field">{zh ? '活动名称（中文）' : 'Chinese event name'}<input name="title-zh" maxLength={160} defaultValue={d?.title.zh} /></label>
          <label className="field">{zh ? '主办方' : 'Organiser'}<input name="organizer" required maxLength={100} defaultValue={d?.organizer} /></label>
          <label className="field">{zh ? '活动短链接' : 'Event URL slug'}<input name="slug" required readOnly={!!event} maxLength={63}
            autoCapitalize="none" pattern="[a-z0-9]+(?:-[a-z0-9]+)*" defaultValue={event?.slug} placeholder="sample-award-2026" /></label>
        </div>
        <div className="form-grid">
          <label className="field">{zh ? '提名类型' : 'Nomination type'}<select name="type" value={type} onChange={(e) => setType(e.target.value as NominationType)}>
            <option value="team">{zh ? '团队' : 'Team'}</option><option value="individual">{zh ? '个人' : 'Individual'}</option><option value="both">{zh ? '个人和团队' : 'Individual & team'}</option>
          </select></label>
          {type === 'both' && <label className="field">{zh ? '评选分组' : 'Award pools'}<select name="pool" defaultValue={d?.poolMode ?? 'separate'}>
            <option value="separate">{zh ? '分开评选' : 'Separate'}</option><option value="combined">{zh ? '合并评选' : 'Combined'}</option>
          </select></label>}
        </div>
        <label className="field">{zh ? '奖项赛道' : 'Award tracks'}<textarea name="tracks" required rows={2} maxLength={6000}
          placeholder={zh ? '每行一条，英文 | 中文' : 'One track per line, English | 中文'}
          defaultValue={d?.tracks.map(({ name }) => [name.en, name.zh].filter(Boolean).join(' | ')).join('\n')} /></label>
        <div className="form-grid">{(['summary', 'description', 'rules', 'prizes'] as const).map((key, index) => {
          const label = ['Directory summary', 'Award introduction', 'Award rules and eligibility', 'Award prize'][index]
          const labelZh = ['目录摘要', '活动介绍', '评选规则与参评资格', '奖品'][index]
          return <div key={key}>
            <label className="field">{zh ? labelZh + '（英文）' : label}<textarea name={key} maxLength={5000} rows={2} defaultValue={d?.[key]?.en} /></label>
            <label className="field">{zh ? labelZh + '（中文）' : label + ' in Chinese'}<textarea name={key + '-zh'} maxLength={5000} rows={2} defaultValue={d?.[key]?.zh} /></label>
          </div>
        })}</div>
        <details open><summary>{zh ? '阶段时间（北京时间）' : 'Timeline · Beijing time'}</summary>
          {stageIds.map((stage) => <fieldset key={stage}><legend>{text(stages[stage], locale)}</legend><div className="form-grid">
            <label className="field">{zh ? '开始' : 'Opens'}<input type="datetime-local" name={stage + '-opens'} defaultValue={localDate(d?.windows[stage]?.opensAt)} /></label>
            <label className="field">{zh ? '截止' : 'Deadline'}<input type="datetime-local" name={stage + '-closes'} defaultValue={localDate(d?.windows[stage]?.closesAt)} /></label>
          </div></fieldset>)}
        </details>
        <details><summary>{zh ? '提名表单、投票与评分设置' : 'Nomination forms, voting and scoring'}</summary>
          {nominationTypes.filter((name) => type === 'both' || name === type).map((name) => <label className="field" key={name}>
            {name === 'team' ? (zh ? '团队表单' : 'Team form') : (zh ? '个人表单' : 'Individual form')}
            <textarea name={`form-${name}`} rows={3} maxLength={16000}
              placeholder="key | label | type | yes | max words | choices"
              defaultValue={d?.forms[name]?.map((f) => [f.key, f.label, f.type, f.required ? 'yes' : 'no', f.maxWords, f.options?.join(', ')].map((part) => part ?? '').join(' | ')).join('\n')} />
            <small>{zh ? '每行一个字段。类型' : 'One field per line. Types'} · {fields.join(', ')}</small>
          </label>)}
          <div className="form-grid">
            <label className="field">{zh ? '每组票数' : 'Votes per pool'}<input name="votes" type="number" min={1} max={200} defaultValue={d?.voting?.votesPerPool} /></label>
            <label className="field">{zh ? '本部门票数上限' : 'Same-department limit'}<input name="department-limit" type="number" min={0} max={200} defaultValue={d?.voting?.sameDepartmentLimit} /></label>
          </div>
          <label><input name="withdrawal" type="checkbox" defaultChecked={d?.voting?.allowWithdrawal} /> {zh ? '允许撤票' : 'Allow withdrawal'}</label>
          <label className="field">{zh ? '评分指标和权重' : 'Scoring criteria and weights'}<textarea name="criteria" rows={2} maxLength={3000}
            placeholder={zh ? '每行一条，名称 | 权重' : 'One per line, Criterion | Weight'}
            defaultValue={d?.criteria?.map((row) => `${row.label} | ${row.weight}`).join('\n')} /></label>
        </details>
        {event && <fieldset><legend>{zh ? '活动图片' : 'Event images'}</legend><div className="form-grid">
          <label className="field">{zh ? '封面' : 'Cover image'}<input name="cover" type="file" accept="image/jpeg,image/png,image/webp" /></label>
          <label className="field">{zh ? '背景' : 'Background image'}<input name="background" type="file" accept="image/jpeg,image/png,image/webp" /></label>
        </div></fieldset>}
        {save.error && <p className="form-error" role="alert">{save.error.message}</p>}
        <div className="form-actions">
          {!save.isPending && <Link className="quiet" to={organizedPath}>{zh ? '取消' : 'Cancel'}</Link>}
          <button type="submit" className="secondary" disabled={save.isPending}>{save.isPending ? (zh ? '正在保存…' : 'Saving…') : (zh ? '保存草稿并预览' : 'Save draft and preview')} →</button>
        </div>
      </form>
    </div>
  </dialog>
}

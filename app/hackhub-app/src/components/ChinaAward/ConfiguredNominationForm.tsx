import { useEffect, useState, type FormEvent } from 'react'
import { Alert } from '@mantine/core'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { AwardField, EntryKind } from '../../services/awardDirectoryService'
import { awardWorkflow, workflowKey, type Answers, type EventNomination, type NominationInput } from '../../services/configuredAwardWorkflow'
import { validatePersonalPhoto } from '../../services/storageService'
import { useAuthStore } from '../../store/authStore'
import { entryKinds, kindLabel } from './registrationRules'
import { NominationFields } from './NominationFields'
import { Failure, Materials, UploadedNominationFile } from './WorkflowCommon'
import { type WorkflowProps, nominationTitleField, typeTrack, useStageWindow } from './workflowStage'
import { overviewPath } from './awardPresentation'

function MemberPicker({ value, names, update, field, event, userId, locale }: WorkflowProps & {
  value: string[]; names: Record<string, string>; field: AwardField;
  update: (ids: string[], names: Record<string, string>) => void
}) {
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  useEffect(() => {
    const timer = window.setTimeout(() => setQ(search.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [search])
  const results = useQuery({ queryKey: [...workflowKey(userId, event.slug), 'members', q],
    queryFn: () => awardWorkflow.members(event.slug, q), enabled: !!q })
  const zh = locale === 'zh'
  return <fieldset><legend>{field.label}{field.required ? ' *' : ''}</legend>
    {value.map(id => <button type="button" key={id} className="quiet" onClick={() => update(value.filter(x => x !== id), names)}>
      {zh ? '移除' : 'Remove'} {names[id] ?? id} ×</button>)}
    <label className="field">{zh ? '查找本届成员' : 'Find an event member'}
      <input type="search" value={search} onChange={e => setSearch(e.target.value)} maxLength={100} /></label>
    {q && search.trim() === q && <>
      {results.isFetching && <span role="status">…</span>}
      <Failure error={results.error} locale={locale} retry={() => void results.refetch()} />
      {results.data?.length === 0 && <p>{zh ? '未找到成员。' : 'No members found.'}</p>}
      {results.data?.map(person => <button type="button" key={person.profileId} className="textlink" disabled={value.includes(person.profileId)}
        onClick={() => { update([...value, person.profileId], { ...names, [person.profileId]: person.name }); setSearch('') }}>
        {person.name}{person.department ? ' · ' + person.department : ''} +</button>)}
    </>}
  </fieldset>
}

interface FormState { title: string; trackId: string; answers: Answers; memberNames: Record<string, string>; fileNames: Record<string, string> }
type Props = WorkflowProps & { original?: EventNomination; done: () => void }

export function ConfiguredNominationForm(props: Props) {
  const kinds = entryKinds(props.event.definition.nominationType)
  const [selectedKind, setKind] = useState<EntryKind>()
  const zh = props.locale === 'zh'
  const slots = useQuery({ queryKey: [...workflowKey(props.userId, props.event.slug), 'submission-slots'],
    queryFn: () => awardWorkflow.submissionSlots(props.event.slug), enabled: !props.original, refetchOnMount: 'always' })
  if (!props.original && slots.error) return <Failure error={slots.error} locale={props.locale} retry={() => void slots.refetch()} />
  if (!props.original && !slots.data) return <p role="status">{zh ? '正在查询已提交的提名…' : 'Checking submitted nominations…'}</p>
  const active = new Set(slots.data?.filter(slot => !slot.deleted).map(slot => slot.nominationType))
  const kind = props.original?.nominationType ?? selectedKind ?? kinds.find(k => !active.has(k)) ?? kinds[0]
  return <section>
    {!props.original && kinds.length > 1 && <div className="workflow-switch" aria-label={zh ? '提名类型' : 'Nomination type'}>
      {kinds.map(k => <button type="button" key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{kindLabel(k, props.locale)}</button>)}
    </div>}
    {(props.original ? [props.original.nominationType] : kinds).map(k => {
      const label = kindLabel(k, props.locale)
      return <div key={JSON.stringify([props.userId, props.event.id, k, props.original?.id, props.original?.revision])} hidden={kind !== k}>
        {!props.original && active.has(k)
          ? <Alert color="blue" title={zh ? '已提交提名' : 'Nomination already submitted'}>
            <p>{zh ? `你已提交一条${label}提名。` : `You have already submitted ${k === 'individual' ? 'an' : 'a'} ${label.toLowerCase()} nomination.`}</p>
            <Link className="secondary" to={overviewPath(props.event) + '/mine'}>{zh ? '我的提名' : 'My Nominations'}</Link>
          </Alert>
          : <NominationEditor {...props} kind={k} />}
      </div>
    })}
  </section>
}

function NominationEditor({ kind, original, done, ...props }: Props & { kind: EntryKind }) {
  const { event, locale, userId } = props
  const zh = locale === 'zh'
  const fields = event.definition.forms[kind] ?? []
  const employeeName = useAuthStore(state => state.user?.name ?? '')
  const [form, setForm] = useState<FormState>(() => ({
    title: original?.title ?? (kind === 'individual' ? employeeName : ''), trackId: original?.trackId ?? event.definition.tracks[0]?.id ?? '',
    answers: original?.answers ?? {}, memberNames: original?.memberNames ?? {}, fileNames: original?.fileNames ?? {},
  }))
  const draftKey = JSON.stringify(['award-nomination', userId, event.id, event.version, kind, original?.id, original?.revision])
  const [hasDraft, setHasDraft] = useState(() => { try { return !!localStorage.getItem(draftKey) } catch { return false } })
  const [message, setMessage] = useState('')
  const [problem, setProblem] = useState('')
  const [review, setReview] = useState(false)
  const cache = useQueryClient()
  const window = useStageWindow(event, original ? 'resubmission' : 'nomination')
  const projectName = nominationTitleField(fields)
  const title = (projectName ? String(form.answers[projectName.key] ?? '') : form.title).trim()
  const setAnswer = (key: string, value: string | string[]) => setForm(old => ({ ...old, answers: { ...old.answers, [key]: value } }))
  const upload = useMutation({ mutationFn: async ({ field, selected }: { field: AwardField; selected: File }) => {
    if (!selected.size || selected.size > 10 * 1024 * 1024) throw new Error(zh ? '文件须非空且不超过 10 MiB。' : 'Choose a nonempty file up to 10 MiB.')
    if (field.type === 'image') { const error = validatePersonalPhoto(selected); if (error) throw new Error(error) }
    return awardWorkflow.file(event.slug, kind, field.key, selected, original?.id)
  }, onSuccess: (file, { field }) => setForm(old => ({ ...old, answers: { ...old.answers, [field.key]: file.id }, fileNames: { ...old.fileNames, [file.id]: file.name } })) })
  const send = useMutation({ mutationFn: async () => {
    const data: NominationInput = { nominationType: kind, trackId: form.trackId, title,
      answers: Object.fromEntries(Object.entries(form.answers).filter(([, v]) => v.length > 0)) }
    return original ? awardWorkflow.resubmit(event.slug, original.id, original.revision, data) : awardWorkflow.submit(event.slug, data)
  }, onSuccess: () => {
    try { localStorage.removeItem(draftKey) } catch { /* Submission is already recorded. */ }
    void cache.invalidateQueries({ queryKey: workflowKey(userId, event.slug) })
    done()
  } })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!window.open || send.isPending || upload.isPending) return
    for (const field of fields) {
      const value = form.answers[field.key]
      if (field.required && !(Array.isArray(value) ? value.length : value?.trim())) {
        setProblem(field.label + (zh ? '为必填项。' : ' is required.')); return
      }
      if (field.maxWords && typeof value === 'string' && value.trim().split(/\s+/u).length > field.maxWords) {
        setProblem(field.label + (zh ? '超过字数上限。' : ' exceeds its word limit.')); return
      }
    }
    if (!title || !form.trackId) { setProblem(zh ? '请填写提名名称并选择赛道。' : 'Enter a nomination title and choose a track.'); return }
    setProblem('')
    if (review) send.mutate()
    else setReview(true)
  }
  const draft = (save: boolean) => {
    setProblem('')
    try {
      if (save) { localStorage.setItem(draftKey, JSON.stringify(form)); setHasDraft(true) }
      else {
        const raw = localStorage.getItem(draftKey)
        if (!raw) throw new Error()
        const stored: FormState = JSON.parse(raw)
        if (typeof stored.title !== 'string' || !event.definition.tracks.some(t => t.id === stored.trackId) || !stored.answers || !stored.fileNames || !stored.memberNames ||
          !Object.values(stored.answers).every(v => typeof v === 'string' || Array.isArray(v) && v.every(s => typeof s === 'string'))) throw new Error()
        setForm(stored)
      }
      setMessage(save ? (zh ? '草稿已保存在此浏览器。' : 'Draft saved in this browser.') : (zh ? '已恢复草稿。' : 'Draft restored.'))
    } catch { setProblem(zh ? '无法访问此浏览器中的草稿。' : 'Could not access the draft in this browser.') }
  }
  return <form className="workflow-form" onSubmit={submit}>
    {!window.open && <p role="status">{window.reason}</p>}
    {!review ? <fieldset disabled={!window.open || send.isPending || upload.isPending}>
      {hasDraft && <div className="workflow-draft" role="group" aria-label={zh ? '本地草稿' : 'Local draft'}>
        <strong>{zh ? '此浏览器中有已保存的提名草稿' : 'A saved nomination draft is available in this browser'}</strong>
        <button type="button" className="secondary" onClick={() => draft(false)}>{zh ? '恢复草稿' : 'Restore draft'}</button>
      </div>}
      <NominationFields definition={event.definition} kind={kind} locale={locale} editor={{
        ...form, changeTitle: title => setForm({ ...form, title }), changeTrack: trackId => setForm({ ...form, trackId }),
        changeAnswer: setAnswer, upload: (field, selected) => upload.mutate({ field, selected }),
        filePreview: (field, id) => <UploadedNominationFile key={id} {...props} id={id} name={form.fileNames[id] ?? field.label} autoPreview
          image={field.type === 'image'} />,
        memberPicker: field => {
          const ids = form.answers[field.key]
          return <MemberPicker {...props} field={field} value={Array.isArray(ids) ? ids : []} names={form.memberNames}
            update={(members, names) => setForm({ ...form, answers: { ...form.answers, [field.key]: members }, memberNames: names })} />
        },
      }} />
    </fieldset> : <section className="workflow-card"><h3>{title}</h3><p>{typeTrack(event, kind, form.trackId, locale)}</p>
      <Materials {...props} autoPreview row={{ nominationType: kind, answers: form.answers, fileNames: form.fileNames, memberNames: form.memberNames }} /></section>}
    {problem && <p role="alert" className="form-error">{problem}</p>}
    <Failure error={upload.error ?? send.error} locale={locale} />
    {(upload.isPending || message) && <p role="status">{upload.isPending ? (zh ? '正在上传…' : 'Uploading…') : message}</p>}
    <div className="workflow-actions">
      {!review && <button type="button" className="textlink" disabled={upload.isPending || !window.open} onClick={() => draft(true)}>{zh ? '保存草稿' : 'Save draft'}</button>}
      {review && <button type="button" className="textlink" disabled={send.isPending} onClick={() => setReview(false)}>{zh ? '返回修改' : 'Back to edit'}</button>}
      <button className="secondary" disabled={!window.open || send.isPending || upload.isPending}>{review ? (zh ? '确认提交' : 'Confirm and submit') : (zh ? '预览提名' : 'Review nomination')}</button>
    </div>
  </form>
}

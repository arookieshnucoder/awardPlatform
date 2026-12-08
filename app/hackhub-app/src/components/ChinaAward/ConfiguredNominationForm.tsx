import { useCallback, useRef, useState, type FormEvent } from 'react'
import { Alert, Combobox, Text, TextInput, useCombobox } from '@mantine/core'
import { useDebouncedValue } from '@mantine/hooks'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { AwardField, EntryKind } from '../../services/awardDirectoryService'
import { awardWorkflow, workflowKey, type DraftMemberInput as MemberInput, type EventNomination, type NominationDraftPayload as FormState, type NominationInput } from '../../services/configuredAwardWorkflow'
import type { NominationAnswer } from '../../lib/nominationFormatting'
import { validatePersonalPhoto } from '../../services/storageService'
import { useAuthStore } from '../../store/authStore'
import { entryKinds, kindLabel } from './registrationRules'
import { NominationFields } from './NominationFields'
import { Failure, Materials, UploadedNominationFile, WorkflowDialog } from './WorkflowCommon'
import { type WorkflowProps, nominationTitleField, typeTrack, useStageWindow } from './workflowStage'
import { overviewPath } from './awardPresentation'
import { CoreTeamMembersInput } from '../DigitalPioneer/CoreTeamMembersInput'

function memberMention(value: string) {
  const query = value.trim().match(/^[@＠](.*)$/u)?.[1].trim() ?? ''
  return /\p{Script=Han}/u.test(query) || query.replace(/\s/g, '').length >= 2 ? query : ''
}

function MemberPicker({ value, names, update, field, event, userId, locale }: WorkflowProps & {
  value: string[]; names: Record<string, string>; field: AwardField;
  update: (ids: string[], names: Record<string, string>) => void
}) {
  const [search, setSearch] = useState('')
  const [composing, setComposing] = useState(false)
  const query = composing ? '' : memberMention(search)
  const [q] = useDebouncedValue(query, 250)
  const combobox = useCombobox({ onDropdownClose: () => combobox.resetSelectedOption() })
  const current = !!query && query === q
  const results = useQuery({ queryKey: [...workflowKey(userId, event.slug), 'members', q],
    queryFn: () => awardWorkflow.members(event.slug, q), enabled: current && combobox.dropdownOpened })
  const options = current ? results.data?.filter(person => !value.includes(person.profileId)) : undefined
  const zh = locale === 'zh'
  const openSearch = (input: string) => {
    combobox.resetSelectedOption()
    if (memberMention(input)) combobox.openDropdown()
    else combobox.closeDropdown()
  }
  const selectMember = (id: string) => {
    const person = options?.find(member => member.profileId === id)
    if (!person) return
    update([...value, id], { ...names, [id]: person.name })
    setSearch('')
    combobox.closeDropdown()
  }
  return <fieldset><legend>{field.label}{field.required ? ' *' : ''}</legend>
    {value.map(id => <button type="button" key={id} className="quiet" onClick={() => update(value.filter(x => x !== id), names)}>
      {zh ? '移除' : 'Remove'} {names[id] ?? id} ×</button>)}
    <Combobox store={combobox} onOptionSubmit={selectMember}>
      <Combobox.Target>
        <TextInput className="field" label={zh ? '查找本届成员' : 'Find an event member'}
          placeholder={zh ? '输入 @ 加中文或英文姓名' : 'Type @ followed by a Chinese or English name'}
          value={search} maxLength={101} autoComplete="off"
          onChange={event => {
            const input = event.currentTarget.value
            setSearch(input)
            if (!composing) openSearch(input)
          }}
          onFocus={event => { if (!composing) openSearch(event.currentTarget.value) }}
          onBlur={() => combobox.closeDropdown()}
          onCompositionStart={() => { setComposing(true); combobox.closeDropdown() }}
          onCompositionEnd={event => {
            setComposing(false)
            setSearch(event.currentTarget.value)
            openSearch(event.currentTarget.value)
          }}
          onKeyDownCapture={event => {
            if (composing || event.nativeEvent.isComposing) event.stopPropagation()
          }} />
      </Combobox.Target>
      <Combobox.Dropdown>
        <Combobox.Options mah={240} style={{ overflowY: 'auto' }}>
          {(!current || results.isFetching) && <Combobox.Empty>
            {zh ? '正在搜索成员…' : 'Searching for members…'}
          </Combobox.Empty>}
          {current && options?.length === 0 && <Combobox.Empty>
            {zh ? '未找到可添加的成员。' : 'No matching members to add.'}
          </Combobox.Empty>}
          {options?.map(person => <Combobox.Option key={person.profileId} value={person.profileId}>
            <Text size="sm">{person.name}</Text>
            {person.department && <Text size="xs" c="dimmed">{person.department}</Text>}
          </Combobox.Option>)}
        </Combobox.Options>
      </Combobox.Dropdown>
    </Combobox>
    {current && <Failure error={results.error} locale={locale} retry={() => void results.refetch()} />}
  </fieldset>
}

type Props = WorkflowProps & { original?: EventNomination; done: () => void; nomineeDisplayName?: string | null }

function uniqueLabel(name: string, used: string[]) {
  let label = name
  for (let suffix = 2; used.includes(label); suffix++) label = `${name} (${suffix})`
  return label
}

function readMemberInput(form: FormState, key: string): MemberInput {
  const edited = form.memberInputs?.[key]
  if (edited) return edited
  const members = form.answers[key]
  const labels: Record<string, string> = {}
  const text: string[] = []
  for (const value of Array.isArray(members) ? members : []) {
    const name = Object.hasOwn(form.memberNames, value) ? form.memberNames[value] : undefined
    if (name) labels[value] = uniqueLabel(name, text)
    text.push(name ? labels[value] : value)
  }
  return { text: text.join('; '), labels }
}

function memberAnswers(input: MemberInput) {
  const idsByLabel = new Map(Object.entries(input.labels).map(([id, label]) => [label, id]))
  const entries = input.text.split(/[;；\r\n]/).map(name => name.trim()).filter(name => /[^\p{White_Space}\p{Cf}]/u.test(name))
  return [...new Set(entries.map(entry => idsByLabel.get(entry) ?? entry))]
}

function TeamMemberPicker({ field, input, update, event, locale, placeholder }: WorkflowProps & {
  field: AwardField
  input: MemberInput
  placeholder?: string
  update: (value: MemberInput, selected?: { id: string; name: string }) => void
}) {
  const { slug } = event
  const search = useCallback(async (query: string, signal: AbortSignal) => {
    const matches = await awardWorkflow.members(slug, query, signal)
    return matches.map(person => ({ id: person.profileId, name: person.name, orgUnit: person.department ?? '', selectionLabel: person.selectionLabel }))
  }, [slug])
  return <CoreTeamMembersInput value={input.text} onChange={text => update({ ...input, text })} scoped={{
    label: field.label,
    required: field.required,
    placeholder: placeholder ?? (locale === 'zh' ? '输入 @ 选择成员，或按「英文名 (部门)」直接输入，例如 Ethan Jiang (HRL-CN)。多人用分号分隔。'
      : 'Use @ to choose a member or enter a name directly, e.g. Ethan Jiang (HRL-CN). Separate members with semicolons.'),
    search,
    memberLabel: person => uniqueLabel(person.selectionLabel ?? (person.orgUnit ? `${person.name} (${person.orgUnit})` : person.name),
      Object.entries(input.labels).filter(([id]) => id !== person.id).map(([, label]) => label)),
    onSelect: (text, person, label) => update({ text, labels: { ...input.labels, [person.id]: label } }, { id: person.id, name: label }),
  }} />
}

export function ConfiguredNominationForm(props: Props) {
  const kinds = entryKinds(props.event.definition.nominationType)
  const [selectedKind, setKind] = useState<EntryKind>()
  const zh = props.locale === 'zh'
  const checkSlots = !props.original && props.event.definition.allowMultipleNominations !== true
  const slots = useQuery({ queryKey: [...workflowKey(props.userId, props.event.slug), 'submission-slots'],
    queryFn: () => awardWorkflow.submissionSlots(props.event.slug), enabled: checkSlots, refetchOnMount: 'always' })
  if (checkSlots && slots.error) return <Failure error={slots.error} locale={props.locale} retry={() => void slots.refetch()} />
  if (checkSlots && !slots.data) return <p role="status">{zh ? '正在查询已提交的提名…' : 'Checking submitted nominations…'}</p>
  const active = new Set(checkSlots ? slots.data?.filter(slot => !slot.deleted).map(slot => slot.nominationType) : [])
  const kind = props.original?.nominationType ?? selectedKind ?? kinds.find(k => !active.has(k)) ?? kinds[0]
  return <section>
    {!props.original && kinds.length > 1 && <div className="workflow-switch" aria-label={zh ? '提名类型' : 'Nomination type'}>
      {kinds.map(k => <button type="button" key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{kindLabel(k, props.locale)}</button>)}
    </div>}
    {(props.original ? [props.original.nominationType] : kinds).map(k => {
      const label = kindLabel(k, props.locale)
      return <div key={JSON.stringify([props.userId, props.event.id, k, props.original?.id, props.original?.revision])} hidden={kind !== k}>
        {active.has(k)
          ? <Alert color="blue" title={zh ? '已提交提名' : 'Nomination already submitted'}>
            <p>{zh ? `你已提交一条${label}提名。` : `You have already submitted ${k === 'individual' ? 'an' : 'a'} ${label.toLowerCase()} nomination.`}</p>
            <Link className="secondary" to={overviewPath(props.event) + '/mine'}>{zh ? '我的提名' : 'My Nominations'}</Link>
          </Alert>
          : <NominationEditor {...props} kind={k} />}
      </div>
    })}
  </section>
}

function NominationEditor({ kind, original, done, nomineeDisplayName, ...props }: Props & { kind: EntryKind }) {
  const { event, locale, userId } = props
  const zh = locale === 'zh'
  const fields = event.definition.forms[kind] ?? []
  const employeeName = useAuthStore(state => state.user?.name ?? '')
  const coordinator = nomineeDisplayName || employeeName
  const [form, setForm] = useState<FormState>(() => ({
    title: original?.title ?? (kind === 'individual' ? coordinator.slice(0, 200) : ''), trackId: original?.trackId ?? event.definition.tracks[0]?.id ?? '',
    answers: original?.answers ?? {}, formats: original?.formats ?? {},
    memberNames: original?.memberNames ?? {}, fileNames: original?.fileNames ?? {},
  }))
  const draftKey = JSON.stringify(['award-nomination', userId, event.id, event.version, kind, original?.id, original?.revision])
  const [legacyDraft, setLegacyDraft] = useState<FormState | null>(() => {
    try { return JSON.parse(localStorage.getItem(draftKey) ?? 'null') } catch { return null }
  })
  const [message, setMessage] = useState('')
  const [problem, setProblem] = useState('')
  const [review, setReview] = useState(false)
  const lastSubmission = useRef<{ payload: string; id: string } | null>(null)
  const cache = useQueryClient()
  const window = useStageWindow(event, original ? 'resubmission' : 'nomination')
  const draftTrack = original ? undefined : form.trackId
  const localDraft = original || legacyDraft?.trackId === draftTrack ? legacyDraft : null
  const clearLocalDraft = () => {
    if (!localDraft) return
    try { localStorage.removeItem(draftKey) } catch { /* The server has already saved the draft or submission. */ }
    setLegacyDraft(null)
  }
  const draftQueryKey = [...workflowKey(userId, event.slug), 'nomination-draft', event.id, event.version, kind, draftTrack, original?.id, original?.revision]
  const savedDraft = useQuery({ queryKey: draftQueryKey,
    queryFn: ({ signal }) => awardWorkflow.draft(event.slug, kind, draftTrack, original, signal),
    enabled: Boolean(original || draftTrack), retry: false })
  const saveDraft = useMutation({
    onMutate: () => cache.cancelQueries({ queryKey: draftQueryKey }),
    mutationFn: () => awardWorkflow.saveDraft(event.slug, kind, event.version, form, original),
    onSuccess: saved => {
      cache.setQueryData(draftQueryKey, saved)
      clearLocalDraft()
      setMessage(zh ? '草稿已保存。' : 'Draft saved.')
    },
  })
  const projectName = nominationTitleField(fields)
  const title = (projectName ? String(form.answers[projectName.key] ?? '') : form.title).trim()
  const setAnswer = (key: string, value: string | string[]) => setForm(old => ({ ...old, answers: { ...old.answers, [key]: value } }))
  const setTeamMembers = (key: string, input: MemberInput, selected?: { id: string; name: string }) => {
    setForm(old => ({
      ...old,
      memberInputs: { ...old.memberInputs, [key]: input },
      answers: { ...old.answers, [key]: memberAnswers(input) },
      memberNames: selected ? { ...old.memberNames, [selected.id]: selected.name } : old.memberNames,
    }))
  }
  const setRichAnswer = (key: string, value: string, format?: NominationAnswer) => setForm(old => {
    const formats = { ...old.formats }
    if (format) formats[key] = format
    else delete formats[key]
    return { ...old, answers: { ...old.answers, [key]: value }, formats }
  })
  const upload = useMutation({ mutationFn: async ({ field, selected }: { field: AwardField; selected: File }) => {
    const maxMiB = field.type === 'attachment' ? field.maxFileMiB ?? 10 : 10
    if (!selected.size || selected.size > maxMiB * 1024 * 1024) throw new Error(zh ? `文件须非空且不超过 ${maxMiB} MiB。` : `Choose a nonempty file up to ${maxMiB} MiB.`)
    if (field.type === 'image') { const error = validatePersonalPhoto(selected); if (error) throw new Error(error) }
    return awardWorkflow.file(event.slug, kind, field.key, selected, original?.id)
  }, onSuccess: (file, { field }) => setForm(old => ({ ...old, answers: { ...old.answers, [field.key]: file.id }, fileNames: { ...old.fileNames, [file.id]: file.name } })) })
  const send = useMutation({ mutationFn: async () => {
    const formats = Object.fromEntries(fields.flatMap(field => {
      const answer = form.answers[field.key]
      const format = form.formats[field.key]
      return field.type === 'richText' && typeof answer === 'string' && answer.trim() && Array.isArray(format)
        ? [[field.key, format] as const] : []
    }))
    const data: NominationInput = { nominationType: kind, trackId: form.trackId, title,
      answers: Object.fromEntries(Object.entries(form.answers).filter(([, value]) => value.length > 0)),
      ...(Object.keys(formats).length ? { formats } : {}) }
    if (original) return awardWorkflow.resubmit(event.slug, original.id, original.revision, data)
    if (!event.definition.allowMultipleNominations) return awardWorkflow.submit(event.slug, data)
    const payload = JSON.stringify(data)
    if (lastSubmission.current?.payload !== payload) lastSubmission.current = { payload, id: crypto.randomUUID() }
    return awardWorkflow.submit(event.slug, { ...data, submissionId: lastSubmission.current.id })
  }, onSuccess: () => {
    clearLocalDraft()
    void cache.invalidateQueries({ queryKey: workflowKey(userId, event.slug) })
    done()
  } })
  const blocked = !window.open || send.isPending || upload.isPending || saveDraft.isPending
  const preview = (e: FormEvent) => {
    e.preventDefault()
    if (blocked || review) return
    for (const field of fields) {
      const value = form.answers[field.key]
      if (field.required && !(Array.isArray(value) ? value.length : /[^\p{White_Space}\p{Cf}]/u.test(value ?? ''))) {
        setProblem(field.label + (zh ? '为必填项。' : ' is required.')); return
      }
      if (field.maxCharacters != null && typeof value === 'string' && value.length > field.maxCharacters) {
        setProblem(field.label + (zh ? '超过字符上限。' : ' exceeds its character limit.')); return
      }
      if (field.maxWords && typeof value === 'string' && (value.match(/[^\p{White_Space}]+/gu)?.length ?? 0) > field.maxWords) {
        setProblem(field.label + (zh ? '超过字数上限。' : ' exceeds its word limit.')); return
      }
    }
    if (!/[^\p{White_Space}\p{Cf}]/u.test(title) || !form.trackId) { setProblem(zh ? '请填写提名名称并选择赛道。' : 'Enter a nomination title and choose a track.'); return }
    setProblem('')
    setReview(true)
  }
  const closeReview = () => {
    if (send.isPending) return
    send.reset()
    setReview(false)
  }
  const restoreDraft = () => {
    setProblem('')
    try {
      const stored = savedDraft.data?.payload ?? localDraft
      if (!stored || typeof stored.title !== 'string' || !event.definition.tracks.some(t => t.id === stored.trackId) || !stored.answers || !stored.fileNames || !stored.memberNames ||
          !Object.values(stored.answers).every(v => typeof v === 'string' || Array.isArray(v) && v.every(s => typeof s === 'string')) ||
          !Object.values(stored.formats ?? {}).every(Array.isArray) ||
          !Object.values(stored.memberInputs ?? {}).every(input => typeof input?.text === 'string' &&
            input.labels && Object.values(input.labels).every(label => typeof label === 'string'))) throw new Error()
      const coreMembers = kind === 'team' && stored.memberInputs?.core_members
      setForm({ ...stored, formats: stored.formats ?? {}, answers: coreMembers
        ? { ...stored.answers, core_members: memberAnswers(coreMembers) } : stored.answers })
      setMessage(zh ? '已恢复草稿。' : 'Draft restored.')
    } catch { setProblem(zh ? '无法恢复这份提名草稿。' : 'Could not restore this nomination draft.') }
  }
  return <form className="workflow-form" onSubmit={preview}>
    {!window.open && <p role="status">{window.reason}</p>}
    <fieldset disabled={blocked || review}>
      {(savedDraft.data?.payload || localDraft) && <div className="workflow-draft" role="group" aria-label={zh ? '提名草稿' : 'Nomination draft'}>
        <strong>{zh ? '有已保存的提名草稿' : 'A saved nomination draft is available'}</strong>
        <button type="button" className="secondary" disabled={savedDraft.isPending} onClick={restoreDraft}>{zh ? '恢复草稿' : 'Restore draft'}</button>
      </div>}
      <NominationFields definition={event.definition} kind={kind} locale={locale} editor={{
        coordinator,
        disabled: blocked || review,
        ...form, changeTitle: title => setForm({ ...form, title }), changeTrack: trackId => {
          setForm(old => ({ ...old, trackId }))
          setMessage('')
          setProblem('')
          saveDraft.reset()
        },
        changeAnswer: setAnswer, changeRichAnswer: setRichAnswer, upload: (field, selected) => upload.mutate({ field, selected }),
        filePreview: (field, id) => <UploadedNominationFile key={id} {...props} id={id} name={form.fileNames[id] ?? field.label} autoPreview
          image={field.type === 'image'} />,
        memberPicker: (field, placeholder) => {
          if (kind === 'team' && field.key === 'core_members') return <TeamMemberPicker {...props} field={field} placeholder={placeholder}
            input={readMemberInput(form, field.key)} update={(value, selected) => setTeamMembers(field.key, value, selected)} />
          const ids = form.answers[field.key]
          return <MemberPicker {...props} field={field} value={Array.isArray(ids) ? ids : []} names={form.memberNames}
            update={(members, names) => setForm({ ...form, answers: { ...form.answers, [field.key]: members }, memberNames: names })} />
        },
      }} />
    </fieldset>
    {problem && <p role="alert" className="form-error">{problem}</p>}
    <Failure error={upload.error} locale={locale} />
    <Failure error={saveDraft.error} locale={locale} />
    {(upload.isPending || message) && <p role="status">{upload.isPending ? (zh ? '正在上传…' : 'Uploading…') : message}</p>}
    <div className="workflow-actions">
      <button type="button" className="textlink" disabled={blocked || review} onClick={() => { setProblem(''); setMessage(''); saveDraft.mutate() }}>
        {saveDraft.isPending ? (zh ? '正在保存…' : 'Saving…') : (zh ? '保存草稿' : 'Save draft')}
      </button>
      <button type="submit" className="secondary" disabled={blocked || review}>{zh ? '预览提名' : 'Review nomination'}</button>
    </div>
    <WorkflowDialog title={review ? (zh ? '预览提名' : 'Nomination preview') : undefined}
      locale={locale} busy={send.isPending} onClose={closeReview}>
      <h3>{title}</h3><p>{typeTrack(event, kind, form.trackId, locale)}</p>
      <Materials {...props} autoPreview row={{ nominationType: kind, ...form }} />
      <Failure error={send.error} locale={locale} />
      <div className="workflow-actions">
        <button type="button" className="textlink" disabled={send.isPending} onClick={closeReview}>{zh ? '返回修改' : 'Back to edit'}</button>
        <button type="button" className="secondary" disabled={blocked} onClick={() => { if (!blocked) send.mutate() }}>
          {send.isPending ? (zh ? '正在提交…' : 'Submitting…') : (zh ? '确认提交' : 'Confirm and submit')}
        </button>
      </div>
    </WorkflowDialog>
  </form>
}

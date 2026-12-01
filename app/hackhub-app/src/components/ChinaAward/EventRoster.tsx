import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/apiClient'
import { workflowKey } from '../../services/configuredAwardWorkflow'
import type { Locale } from '../../services/awardDirectoryService'

const labels = {
  nominee: ['Nominee', '提名人'], hod: ['Approving HoD', 'HoD 审批人'], voter: ['Voter', '投票人'],
  scorer: ['Committee scorer', '评分委员'], eventAdmin: ['Event administrator', '活动管理员'],
} as const
type Grants = Record<keyof typeof labels, boolean>
type Entry = Grants & { email: string; department: string; hodId: string | null; profileId?: string; name?: string; imported?: boolean }
const empty: Entry = { email: '', department: '', hodId: null, nominee: false, hod: false, voter: false, scorer: false, eventAdmin: false }
const roles = Object.keys(labels) as (keyof Grants)[]

export function EventRoster({ slug, userId, locale }: { slug: string; userId: string; locale: Locale }) {
  const zh = locale === 'zh'
  const cache = useQueryClient()
  const [entry, setEntry] = useState(empty)
  const [success, setSuccess] = useState('')
  const key = workflowKey(userId, slug)
  const endpoint = '/api/v1/award-events/' + encodeURIComponent(slug) + '/workflow/roster'
  const list = useQuery({ queryKey: [...key, 'roster'], queryFn: () => api.get<Entry[]>(endpoint) })
  const rows = list.data ?? []
  const save = useMutation({
    mutationFn: (person: Entry) => {
      const { email, department, nominee, voter, scorer, eventAdmin, hod, profileId } = person
      const payload = { email, department, nominee, voter, scorer, eventAdmin, hod, hodId: nominee ? person.hodId : null }
      return profileId ? api.put(endpoint + '/' + profileId, payload) : api.post(endpoint, payload)
    },
    onSuccess: (_, submitted) => {
      setSuccess((zh ? '已保存权限 · ' : 'Permissions saved · ') + submitted.email)
      setEntry(empty)
      void cache.invalidateQueries({ queryKey: ['award-workflow'] })
      void cache.invalidateQueries({ queryKey: ['award-directory', userId] })
    },
  })
  const select = (person: Entry) => { setEntry(person); setSuccess(''); save.reset() }
  function submit(e: FormEvent) { e.preventDefault(); setSuccess(''); if (!save.isPending) save.mutate(entry) }
  if (list.isError) return <p role="alert">{list.error.message}</p>
  return <section aria-labelledby="roster-title">
    <h2 id="roster-title">{zh ? '本届活动人员与权限' : 'Event people and permissions'}</h2>
    <p>{zh ? '用员工已登录平台的邮箱添加成员。先添加审批 HoD，再为提名人指定 HoD。' :
      'Add people by the email on their portal account. Add the approving HoD first, then assign that HoD to a nominee.'}</p>
    <form className="event-form" onSubmit={submit}><fieldset disabled={save.isPending || list.isPending}>
      <legend>{entry.profileId ? (zh ? '编辑成员' : 'Edit member') : (zh ? '添加成员' : 'Add member')}</legend>
      <div className="form-grid">
        <label className="field">{zh ? '账号邮箱' : 'Account email'}<input type="email" required maxLength={320} value={entry.email}
          readOnly={!!entry.profileId} onChange={e => setEntry({ ...entry, email: e.target.value })} /></label>
        <label className="field">{zh ? '部门（用于本届投票规则）' : 'Department for voting rules'}<input maxLength={120} value={entry.department}
          onChange={e => setEntry({ ...entry, department: e.target.value })} /></label>
      </div>
      <div className="event-roles">{roles.map(role => <label key={role}><input type="checkbox" checked={entry[role]}
        onChange={e => setEntry({ ...entry, [role]: e.target.checked })} /> {labels[role][zh ? 1 : 0]}</label>)}</div>
      {entry.nominee && <label className="field">{zh ? '负责此人的 HoD' : 'Assigned HoD'}
        <select required value={entry.hodId ?? ''} onChange={e => setEntry({ ...entry, hodId: e.target.value || null })}>
          <option value="">{zh ? '选择本届 HoD' : 'Choose an event HoD'}</option>
          {rows.filter(row => row.hod && row.profileId && row.profileId !== entry.profileId).map(row =>
            <option key={row.profileId} value={row.profileId}>{row.name} · {row.email}</option>)}
        </select></label>}
      <div className="form-actions">{entry.profileId && <button type="button" className="quiet" onClick={() => select(empty)}>{zh ? '取消编辑' : 'Cancel edit'}</button>}
        <button type="submit" className="secondary">{zh ? '保存权限' : 'Save permissions'}</button></div>
    </fieldset></form>
    {save.isError && <p role="alert" className="form-error">{save.error.message}</p>}
    {success && <p role="status">{success}</p>}
    <ul className="event-member-list">{rows.map(row => <li key={row.profileId ?? row.email}><div><b>{row.name}</b> · {row.email}<br/>
      <small>{roles.filter(role => row[role]).map(role => labels[role][zh ? 1 : 0]).join(' · ') || (zh ? '成员' : 'Member')}</small></div>
      {row.imported ? <small>{zh ? '来自 XLSX 名单' : 'Imported from XLSX'}</small>
        : <button className="textlink" type="button" disabled={save.isPending} onClick={() => select(row)}>{zh ? '编辑' : 'Edit'}</button>}</li>)}</ul>
  </section>
}

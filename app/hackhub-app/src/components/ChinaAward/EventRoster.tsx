import { useState, type FormEvent } from 'react'
import { Modal, Pagination } from '@mantine/core'
import { useDebouncedValue } from '@mantine/hooks'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/apiClient'
import { workflowKey } from '../../services/configuredAwardWorkflow'
import type { Locale } from '../../services/awardDirectoryService'
import { formatDate } from './awardPresentation'

const labels = {
  nominee: ['Nomination', '提名'], hod: ['HoD approval', 'HoD 审批'], voter: ['Voting', '投票'],
  scorer: ['Committee judge', '委员会评委'], eventAdmin: ['Event administrator', '活动管理员'],
} as const
type Grants = Record<keyof typeof labels, boolean>
type Person = {
  id: string; profileId: string | null; name: string; email: string; department: string; createdAt: string | null;
  owner: boolean; imported: boolean; hodId: string | null; hodName: string; hodKey: string | null;
  assigned: Grants; workbook: Grants;
}
type PeoplePage = { content: Person[]; page: number; pageSize: number; total: number }
const roles = Object.keys(labels) as (keyof Grants)[]

const readPage = (endpoint: string, page: number, q: string, department = '', role = '') =>
  api.get<PeoplePage>(endpoint + '?' + new URLSearchParams({ page: String(page), q, department, role }))

function PeopleNav({ data, onPage }: { data?: PeoplePage; onPage: (page: number) => void }) {
  if (!data) return null
  const pages = Math.ceil(data.total / data.pageSize)
  return pages > 1 ? <Pagination total={pages} value={data.page + 1} onChange={value => onPage(value - 1)} /> : null
}

function PersonPermissions({ person, locale, endpoint, queryKey, separateVotingRoster, scoringEnabled, onClose, onSaved }: {
  person: Person; locale: Locale; endpoint: string; queryKey: readonly string[];
  separateVotingRoster: boolean; scoringEnabled: boolean;
  onClose: () => void; onSaved: () => void
}) {
  const zh = locale === 'zh'
  const [assigned, setAssigned] = useState(person.assigned)
  const [department, setDepartment] = useState(person.department)
  const [head, setHead] = useState({ id: person.hodId ?? '', name: person.hodName })
  const [headSearch, setHeadSearch] = useState('')
  const [headPage, setHeadPage] = useState(0)
  const [q] = useDebouncedValue(headSearch, 250)
  const admin = person.owner || assigned.eventAdmin
  const needsHead = assigned.nominee && !person.workbook.nominee && !admin
  const heads = useQuery({ queryKey: [...queryKey, 'approver-picker', q, headPage], enabled: needsHead,
    queryFn: () => readPage(endpoint, headPage, q, '', 'assigned-hod') })
  const candidates = heads.data?.content.filter(row => row.profileId !== person.profileId && row.hodKey) ?? []
  const save = useMutation({
    mutationFn: () => api.put(endpoint + '/' + person.profileId, {
      ...assigned, department,
      nominee: assigned.nominee && !!head.id,
      hodId: assigned.nominee && head.id ? head.id : null,
    }),
    onSuccess: onSaved,
  })
  function submit(e: FormEvent) {
    e.preventDefault()
    if (!save.isPending) save.mutate()
  }
  return <Modal opened onClose={onClose} withCloseButton={!save.isPending} closeOnEscape={!save.isPending}
    closeOnClickOutside={!save.isPending} centered withinPortal={false}
    title={zh ? '编辑活动权限' : 'Edit event permissions'}>
    <p><strong>{person.name}</strong><br />{person.email}</p>
    <form className="event-form" onSubmit={submit}>
      <fieldset disabled={save.isPending}>
        <label className="field">{zh ? '本活动部门' : 'Department in this event'}
          <input maxLength={120} value={department} readOnly={person.imported} onChange={e => setDepartment(e.target.value)} />
        </label>
        <div className="event-roles">{roles.map(role => {
          const inherited = person.workbook[role]
          const usesVotingRoster = separateVotingRoster && (role === 'voter' || role === 'scorer')
          const scoringUnavailable = usesVotingRoster && role === 'scorer' && !scoringEnabled
          const automatic = usesVotingRoster ? person.owner : admin
          const granted = !scoringUnavailable && (automatic || assigned[role] || inherited)
          return <label key={role}><input type="checkbox" checked={granted}
            disabled={scoringUnavailable || inherited || (automatic && role !== 'eventAdmin') || person.owner}
            onChange={e => setAssigned({ ...assigned, [role]: e.target.checked })} />
            {' '}{labels[role][zh ? 1 : 0]}</label>
        })}</div>
        {admin && !separateVotingRoster && <p>{zh ? '活动管理员自动拥有本活动的全部权限。' : 'Event administrators receive all permissions for this event.'}</p>}
        {separateVotingRoster && <p>{person.owner
          ? (zh ? '创建者可直接投票，活动启用评分后也可直接评分。' : 'The event creator can vote and can score when scoring is enabled.')
          : (zh ? '名单提供初始权限。活动管理员可补授投票权限，以及本活动已启用的评分权限。'
            : 'The roster provides the initial permissions. Event administrators can grant voting and, when enabled, scoring.')}</p>}
        {person.imported && <p>{zh ? '从名单导入的权限由工作簿管理。' : 'Permissions imported from the roster are managed in the workbook.'}</p>}
        {needsHead && <>
          <label className="field">{zh ? '查找本活动 HoD' : 'Find an event HoD'}
            <input type="search" maxLength={320} value={headSearch} onChange={e => { setHeadSearch(e.target.value); setHeadPage(0) }} />
          </label>
          <label className="field">{zh ? '负责审批的 HoD' : 'Assigned HoD'}
            <select required value={head.id} onChange={e => setHead({
              id: e.target.value, name: candidates.find(row => row.hodKey === e.target.value)?.name ?? '',
            })}>
              <option value="">{zh ? '选择 HoD' : 'Choose an event HoD'}</option>
              {head.id && !candidates.some(row => row.hodKey === head.id) && <option value={head.id}>{head.name}</option>}
              {candidates.map(row => <option key={row.id} value={row.hodKey!}>{row.name} · {row.email}</option>)}
            </select>
          </label>
          <PeopleNav data={heads.data} onPage={setHeadPage} />
          {heads.error && <p role="alert" className="form-error">{heads.error.message}</p>}
        </>}
        {save.error && <p role="alert" className="form-error">{save.error.message}</p>}
        <div className="form-actions">
          <button type="button" className="quiet" onClick={onClose}>{zh ? '取消' : 'Cancel'}</button>
          <button type="submit" className="secondary">{zh ? '保存权限' : 'Save permissions'}</button>
        </div>
      </fieldset>
    </form>
  </Modal>
}

const permissionFilters = [
  ['', 'All permissions', '全部权限'], ['assigned', 'Has event permissions', '已有活动权限'], ['unassigned', 'No event permissions', '暂无活动权限'],
  ['admin', ...labels.eventAdmin], ['nominee', ...labels.nominee], ['voter', ...labels.voter], ['scorer', ...labels.scorer],
  ['hod', ...labels.hod], ['imported', 'Imported from XLSX', '来自 XLSX 名单'],
]

export function EventRoster({ slug, userId, locale, separateVotingRoster = false, scoringEnabled = true }: {
  slug: string; userId: string; locale: Locale; separateVotingRoster?: boolean; scoringEnabled?: boolean;
}) {
  const zh = locale === 'zh'
  const lang = zh ? 2 : 1
  const cache = useQueryClient()
  const [page, setPage] = useState(0)
  const [search, setSearch] = useState('')
  const [department, setDepartment] = useState('')
  const [role, setRole] = useState('')
  const [selected, setSelected] = useState<Person | null>(null)
  const [success, setSuccess] = useState('')
  const [q] = useDebouncedValue(search, 250)
  const [dept] = useDebouncedValue(department, 250)
  const key = workflowKey(userId, slug)
  const endpoint = '/api/v1/award-events/' + encodeURIComponent(slug) + '/workflow/people'
  const list = useQuery({ queryKey: [...key, 'people', page, q, dept, role],
    queryFn: () => readPage(endpoint, page, q, dept, role) })
  const rows = list.data?.content ?? []
  return <section aria-labelledby="roster-title">
    <h2 id="roster-title">{zh ? '本届活动人员与权限' : 'Event people and permissions'}</h2>
    <div className="event-people-filters">
      <label className="field">{zh ? '姓名或邮箱' : 'Search by name or email'}
        <input type="search" maxLength={320} value={search} onChange={e => { setSearch(e.target.value); setPage(0) }} />
      </label>
      <label className="field">{zh ? '部门' : 'Department'}
        <input type="search" maxLength={120} value={department} onChange={e => { setDepartment(e.target.value); setPage(0) }} />
      </label>
      <label className="field">{zh ? '活动权限' : 'Event permissions'}
        <select value={role} onChange={e => { setRole(e.target.value); setPage(0) }}>
          {permissionFilters.map(option => <option key={option[0]} value={option[0]}>{option[lang]}</option>)}
        </select>
      </label>
    </div>
    {success && <p role="status">{success}</p>}
    {list.isPending && <p role="status">{zh ? '正在加载人员…' : 'Loading users…'}</p>}
    {list.error && <p role="alert" className="form-error">{list.error.message}</p>}
    {list.data && <div className="event-people-table">
      <table>
        <thead><tr>{(zh ? ['用户', '部门', '账号创建时间', '操作'] : ['User', 'Department', 'Account created', 'Actions'])
          .map(header => <th scope="col" key={header}>{header}</th>)}</tr></thead>
        <tbody>
          {!rows.length && <tr><td colSpan={4}>{zh ? '没有符合条件的用户。' : 'No users found.'}</td></tr>}
          {rows.map(person => <tr key={person.id}>
            <td><strong>{person.name}</strong><br /><small>{person.email}</small>
              {person.imported && <small className="event-people-source">{zh ? '来自 XLSX 名单' : 'Imported from XLSX'}</small>}
            </td>
            <td>{person.department || '—'}</td>
            <td>{person.createdAt ? <time dateTime={person.createdAt}>{formatDate(Date.parse(person.createdAt), locale)}</time> : '—'}</td>
            <td>{person.profileId
              ? <button type="button" className="textlink" onClick={() => { setSuccess(''); setSelected(person) }}>
                {zh ? '编辑权限' : 'Edit permissions'}<span className="event-people-sr"> · {person.name}</span>
              </button> : <small>{zh ? '尚未登录' : 'No linked account'}</small>}</td>
          </tr>)}
        </tbody>
      </table>
      <div className="event-people-pagination">
        <span>{zh ? `共 ${list.data.total} 人` : `${list.data.total} people`}</span>
        <PeopleNav data={list.data} onPage={setPage} />
      </div>
    </div>}
    {selected && <PersonPermissions key={selected.id} person={selected} locale={locale} endpoint={endpoint} queryKey={key}
      separateVotingRoster={separateVotingRoster} scoringEnabled={scoringEnabled}
      onClose={() => setSelected(null)} onSaved={() => {
        setSuccess((zh ? '已保存权限 · ' : 'Permissions saved · ') + selected.name)
        setSelected(null)
        void cache.invalidateQueries({ queryKey: key })
        void cache.invalidateQueries({ queryKey: ['award-directory', userId] })
      }} />}
  </section>
}

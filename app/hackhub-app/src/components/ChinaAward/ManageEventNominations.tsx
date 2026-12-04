import { useState } from 'react'
import { Modal } from '@mantine/core'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { awardWorkflow, workflowKey, type ManagedNomination } from '../../services/configuredAwardWorkflow'
import { CandidateDetailsDialog } from './AwardCandidateCard'
import { Failure } from './WorkflowCommon'
import { typeTrack, type WorkflowProps } from './workflowStage'

export function ManageEventNominations({ event, locale, userId }: WorkflowProps) {
  const zh = locale === 'zh'
  const [search, setSearch] = useState('')
  const [showDeleted, setShowDeleted] = useState(false)
  const [selected, setSelected] = useState<ManagedNomination | null>(null)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const cache = useQueryClient()
  const key = workflowKey(userId, event.slug)
  const list = useQuery({ queryKey: [...key, 'managed-nominations'], queryFn: () => awardWorkflow.manageNominations(event.slug) })
  const detail = list.data?.find(row => row.id === detailId && !row.deleted) ?? null
  const remove = useMutation({
    mutationFn: (id: string) => awardWorkflow.deleteNomination(event.slug, id),
    onSuccess: async () => {
      setSelected(null)
      setNotice(zh ? '提名已删除，原始记录已保留。' : 'Nomination deleted. The original record has been retained.')
      await cache.invalidateQueries({ queryKey: key })
    },
  })
  const term = search.trim().toLowerCase()
  const rows = list.data?.filter(row => (showDeleted || !row.deleted) &&
    (row.title + ' ' + row.submitterName).toLowerCase().includes(term))
  const statuses = zh ? { pending: '待审批', approved: '已通过', rejected: '已退回' }
    : { pending: 'Pending approval', approved: 'Approved', rejected: 'Returned' }
  return <>
    <div className="workflow-filters">
      <label className="field">{zh ? '搜索提名或提名人' : 'Search by nomination or submitter'}
        <input type="search" value={search} onChange={e => setSearch(e.target.value)} />
      </label>
      <label><input type="checkbox" checked={showDeleted} onChange={e => setShowDeleted(e.target.checked)} />
        {' '}{zh ? '显示已删除记录' : 'Show deleted nominations'}</label>
    </div>
    {notice && <p role="status">{notice}</p>}
    <Failure error={list.error} locale={locale} retry={() => void list.refetch()} />
    {list.isPending && <p role="status">{zh ? '正在加载提名…' : 'Loading nominations…'}</p>}
    {rows && <div className="workflow-table"><table>
      <thead><tr>{(zh ? ['提名', '赛道', '状态', '操作'] : ['Nomination', 'Track', 'Status', 'Actions'])
        .map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{rows.length ? rows.map(row => <tr key={row.id} className={row.deleted ? undefined : 'workflow-detail-row'}
        onDoubleClick={row.deleted ? undefined : e => {
          if (e.target instanceof Element && !e.target.closest('button')) setDetailId(row.id)
        }}>
        <td><strong>{row.title}</strong><br /><small>{row.submitterName}</small></td>
        <td>{typeTrack(event, row.nominationType, row.trackId, locale)}</td>
        <td>{row.deleted ? (zh ? '已删除' : 'Deleted') : statuses[row.status]}</td>
        <td>{row.deleted
          ? <small>{row.deleteBy}</small>
          : <div className="workflow-row-actions">
            <button type="button" className="textlink" aria-haspopup="dialog" onClick={() => setDetailId(row.id)}>
              {zh ? '查看详情' : 'View details'}
            </button>
            <button type="button" className="textlink nomination-delete" onClick={() => {
              remove.reset(); setNotice(''); setSelected(row)
            }}>{zh ? '删除' : 'Delete'}</button>
          </div>}</td>
      </tr>) : <tr><td colSpan={4}>{zh ? '没有符合条件的提名。' : 'No matching nominations.'}</td></tr>}</tbody>
    </table></div>}
    <CandidateDetailsDialog candidate={detail} event={event} locale={locale} userId={userId} onClose={() => setDetailId(null)} />
    <Modal opened={!!selected} withinPortal={false} centered title={zh ? '删除提名？' : 'Delete nomination?'}
      closeOnEscape={!remove.isPending} closeOnClickOutside={!remove.isPending} withCloseButton={!remove.isPending}
      onClose={() => { if (!remove.isPending) setSelected(null) }}>
      <p><strong>{selected?.title}</strong></p>
      <p>{zh ? '删除后，该提名将从提名、审批、投票和评分列表移除。表单、附件及历史记录会保留。'
        : 'This nomination will be removed from active nomination, approval, voting and scoring lists. Its form, attachments and history will be retained.'}</p>
      <Failure error={remove.error} locale={locale} />
      <div className="form-actions">
        <button type="button" className="quiet" disabled={remove.isPending} onClick={() => setSelected(null)}>{zh ? '取消' : 'Cancel'}</button>
        <button type="button" className="secondary nomination-delete" disabled={remove.isPending || !selected}
          onClick={() => { if (selected) remove.mutate(selected.id) }}>{zh ? '确认删除' : 'Confirm deletion'}</button>
      </div>
    </Modal>
  </>
}

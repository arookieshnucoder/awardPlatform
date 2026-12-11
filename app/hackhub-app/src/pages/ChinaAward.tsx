import { lazy, Suspense, useEffect, useState } from 'react'
import { useDebouncedValue } from '@mantine/hooks'
import { Modal } from '@mantine/core'
import { Link, matchPath, Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { IconGlobe, IconMenu2, IconSearch, IconStar } from '@tabler/icons-react'
import { useAuthStore } from '../store/authStore'
import { awardDirectory, type AwardEvent, type AwardStatus, type AwardView, type Locale } from '../services/awardDirectoryService'
import { AwardReel } from '../components/ChinaAward/AwardReel'
import { AwardRulesPreview } from '../components/ChinaAward/AwardRulesPreview'
import { AwardTimeline } from '../components/ChinaAward/AwardTimeline'
import { canOpenWorkflow, sectionStage, stageNotice } from '../components/ChinaAward/workflowStage'
import { entryKinds } from '../components/ChinaAward/registrationRules'
import { showEntryNotice } from '../lib/entryNotice'
import { awardWorkflow, workflowKey } from '../services/configuredAwardWorkflow'
import { backdrop, directoryPath, editPath, eventPath, formatDate, legacyPath, managerApproval, milestones, overviewPath, statusOf, text, theme } from '../components/ChinaAward/awardPresentation'
import boschLogo from '../components/ChinaAward/assets/bosch.svg'
import '../components/ChinaAward/ConfiguredAwardWorkflow.css'
import './ChinaAward.css'

const AwardEditor = lazy(() => import('../components/ChinaAward/AwardEditor').then(module => ({ default: module.AwardEditor })))
const EventRoster = lazy(() => import('../components/ChinaAward/EventRoster').then(module => ({ default: module.EventRoster })))
const workflowSections = ['nominate', 'mine', 'approvals', 'browse', 'votes', 'records', 'scoring', 'results', 'manage-nominations']

const viewPaths = { all: directoryPath, following: directoryPath + '/following', organized: directoryPath + '/organized' }
const views = {
  all: { en: 'Award Events', zh: '奖项活动' },
  following: { en: 'Following Events', zh: '我关注的活动' },
  organized: { en: 'Organized Events', zh: '我组织的活动' },
}
const statusNames = {
  all: { en: 'All statuses', zh: '全部状态' },
  open: { en: 'In progress', zh: '进行中' },
  upcoming: { en: 'Upcoming', zh: '即将开始' },
  closed: { en: 'Closed', zh: '已结束' },
  draft: { en: 'Draft', zh: '草稿' },
}
const typeNames = {
  team: { en: 'Team', zh: '团队' },
  individual: { en: 'Individual', zh: '个人' },
  both: { en: 'Individual & team', zh: '个人和团队' },
}

function useFollow(userId: string) {
  const cache = useQueryClient()
  return useMutation({
    mutationFn: awardDirectory.follow,
    onSuccess: () => cache.invalidateQueries({ queryKey: ['award-directory', userId] }),
  })
}

function Bookmark({ event, locale, userId }: { event: AwardEvent; locale: Locale; userId: string }) {
  const toggle = useFollow(userId)
  const zh = locale === 'zh'
  const label = event.followed ? (zh ? '取消关注' : 'Unfollow') : (zh ? '关注' : 'Follow')
  if (!event.published) return null
  return <>
    <button className="bookmark" type="button" aria-pressed={event.followed} title={label}
      aria-label={`${label} · ${text(event.definition.title, locale)}`} disabled={toggle.isPending} onClick={() => toggle.mutate(event)}><IconStar size={20} /></button>
    {toggle.isError && <span role="alert" className="form-error">{zh ? '关注状态更新失败' : 'Could not update following.'}</span>}
  </>
}

function useCreationAccess(userId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['award-directory', userId, 'creation-access'],
    queryFn: awardDirectory.creationAccess,
    enabled,
    retry: false,
  })
}

function Directory({ view, home = false, locale, userId }: {
  view: AwardView; home?: boolean; locale: Locale; userId: string
}) {
  const [query, setQuery] = useState('')
  const [search] = useDebouncedValue(query.trim(), 250)
  const [status, setStatus] = useState<AwardStatus>('all')
  const [page, setPage] = useState(0)
  const events = useQuery({
    queryKey: ['award-directory', userId, view, page, status, search],
    queryFn: () => awardDirectory.list(view, page, status, search),
    enabled: query.trim() === search,
  })
  const highlights = useQuery({
    queryKey: ['award-directory', userId, 'highlights'],
    queryFn: awardDirectory.highlights,
    enabled: home,
  })
  const zh = locale === 'zh'
  const creationAccess = useCreationAccess(userId, view !== 'following')
  const matches = events.data?.content ?? []
  const featured = highlights.data?.featured ?? []
  const pageCount = events.data ? Math.ceil(events.data.total / events.data.pageSize) : 0
  const loading = events.isPending || query.trim() !== search
  useEffect(() => {
    if (events.data && page >= Math.max(1, pageCount)) setPage(Math.max(0, pageCount - 1))
  }, [events.data, page, pageCount])
  const goToPage = (next: number) => {
    setPage(next)
    document.getElementById('directory')?.scrollIntoView?.({ block: 'start' })
  }
  const now = Date.now()
  const upcoming = [...(highlights.data?.upcoming ?? []), ...featured.filter(event => event.entryType === 'legacy')]
    .flatMap((event) => milestones(event).map((milestone) => ({ event, ...milestone })))
    .filter(({ at }) => at >= now).sort((a, b) => a.at - b.at).slice(0, 3)

  return <main className="wrap">
    {home && <AwardReel events={featured} locale={locale} />}
    <section className="directory" id="directory" aria-labelledby="award-directory-heading">
      <div className="section-head">
        <div className="title-with-count"><h2 id="award-directory-heading">{text(views[view], locale)}</h2>
          {events.data && !loading && <span className="count">{events.data.total}</span>}</div>
        <div className="tools">
          <label className="search"><IconSearch size={18} /><input type="search" maxLength={320} value={query}
            onChange={(e) => { setQuery(e.target.value); setPage(0) }}
            placeholder={zh ? '搜索活动' : 'Search events'} aria-label={zh ? '搜索活动' : 'Search events'} /></label>
          <select aria-label={zh ? '按活动状态筛选' : 'Filter by event status'} value={status}
            onChange={(e) => { setStatus(e.target.value as AwardStatus); setPage(0) }}>
            {(Object.keys(statusNames) as (keyof typeof statusNames)[]).filter((key) => key !== 'draft' || view === 'organized')
              .map((key) => <option key={key} value={key}>{text(statusNames[key], locale)}</option>)}
          </select>
          {view !== 'following' && !creationAccess.isError && creationAccess.data?.canCreate === true &&
            <Link className="secondary" to={directoryPath + '/manage'}>{zh ? '＋ 创建活动' : '+ Create event'}</Link>}
        </div>
      </div>
      {loading && <p role="status">{zh ? '正在加载活动…' : 'Loading events…'}</p>}
      {!loading && events.isError && <p role="alert" className="empty">{zh ? '活动加载失败。' : 'Unable to load events.'} <button type="button" onClick={() => void events.refetch()}>{zh ? '重试' : 'Retry'}</button></p>}
      {!loading && !events.isError && (matches.length ? <div className="cards">
        {matches.map((event) => {
          const current = statusOf(event, now)
          const next = milestones(event).find(({ at }) => at >= now)
          return <article className={`card ${theme(event)}`} key={event.id} style={backdrop(event.coverUrl)}>
            <Link className="card-link" to={eventPath(event)} aria-labelledby={`award-title-${event.id}`}>
              <div className="art" aria-hidden />
              <div className="card-body">
                <div className="card-first"><span className={`status ${current}`}>{text(statusNames[current], locale)}</span></div>
                <h3 id={`award-title-${event.id}`}>{text(event.definition.title, locale)}</h3>
                <p className="meta">{event.definition.organizer} · {text(typeNames[event.definition.nominationType], locale)} · {event.definition.tracks.length}{zh ? ' 条赛道' : ' tracks'}</p>
                <div className="card-last"><span className="subtle">{next && formatDate(next.at, locale, { day: 'numeric', month: 'short' }) + ' · ' + text(next.label, locale)}</span>
                  <span className="textlink">{zh ? '查看活动 →' : 'View event →'}</span></div>
              </div>
            </Link>
            <Bookmark {...{ event, locale, userId }} />
          </article>
        })}
      </div> : <div className="empty">
        {view === 'following' && !search && status === 'all' ? (zh ? '点击活动卡片上的星标即可关注。' : 'Follow an event using the bookmark on its card.')
          : (zh ? '没有匹配的活动。' : 'No matching events.')}
        {(search || status !== 'all') && <button type="button" onClick={() => { setQuery(''); setStatus('all'); setPage(0) }}>{zh ? '清除筛选' : 'Clear filters'}</button>}
      </div>)}
      {!loading && !events.isError && pageCount > 1 && <nav className="directory-pagination" aria-label={zh ? '奖项活动分页' : 'Award event pages'}>
        <button type="button" className="secondary" disabled={page === 0} onClick={() => goToPage(page - 1)}>{zh ? '上一页' : 'Previous'}</button>
        <span aria-live="polite">{zh ? `第 ${page + 1} / ${pageCount} 页` : `Page ${page + 1} of ${pageCount}`}</span>
        <button type="button" className="secondary" disabled={page + 1 >= pageCount} onClick={() => goToPage(page + 1)}>{zh ? '下一页' : 'Next'}</button>
      </nav>}
    </section>
    {home && upcoming.length > 0 && <section className="agenda" aria-labelledby="award-agenda-heading">
      <div className="agenda-head"><h2 id="award-agenda-heading">{zh ? '近期日程' : 'Upcoming milestones'}</h2><span className="subtle">{zh ? '北京时间' : 'Beijing time'}</span></div>
      <div className="agenda-list">{upcoming.map(({ event, at, label }) => <Link className="milestone" key={`${event.id}:${at}:${label.en}`}
        to={event.entryType === 'legacy' ? legacyPath : overviewPath(event) + '#timeline'}>
        <span className="daybox"><span>{formatDate(at, locale, { month: 'short' })}</span><b>{formatDate(at, locale, { day: 'numeric' })}</b></span>
        <span><strong>{text(label, locale)}</strong><small>{text(event.definition.title, locale)}</small></span>
      </Link>)}</div>
    </section>}
  </main>
}

function useEventRecord(userId: string, slug: string) {
  return useQuery({ queryKey: ['award-directory', userId, 'event', slug], queryFn: () => awardDirectory.get(slug) })
}

function useEventPermissions(userId: string, slug: string, event?: AwardEvent) {
  return useQuery({ queryKey: [...workflowKey(userId, slug), 'access'], queryFn: () => awardWorkflow.access(slug),
    enabled: !!slug && (!event || (event.entryType === 'configured' && event.published)), retry: false })
}

function EventNavigation({ userId, locale, slug, section }: {
  userId: string; locale: Locale; slug: string; section?: string;
}) {
  const { data: event } = useEventRecord(userId, slug)
  const access = useEventPermissions(userId, slug, event)
  const permissions = event?.published && !access.isError ? access.data : undefined
  const zh = locale === 'zh'
  const root = directoryPath + '/e/' + encodeURIComponent(slug)
  const guard = (e: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    if (event && permissions) showEntryNotice(e, stageNotice({ ...event, canManage: permissions.canManage }, sectionStage(path)))
  }
  return <>
    <Link to={root} aria-current={!section ? 'page' : undefined}>{zh ? '概览' : 'Overview'}</Link>
    {canOpenWorkflow(permissions, 'nominate') && <Link to={root + '/nominate'} onClick={e => guard(e, 'nominate')}
      aria-current={section === 'nominate' ? 'page' : undefined}>{zh ? '提名' : 'Nomination'}</Link>}
    {canOpenWorkflow(permissions, 'browse') && <Link to={root + '/browse'} onClick={e => guard(e, 'browse')}
      aria-current={section === 'browse' ? 'page' : undefined}>{zh ? '浏览与投票' : 'Browse & Vote'}</Link>}
  </>
}

function Overview({ locale, userId }: { locale: Locale; userId: string }) {
  const { slug = '', section } = useParams()
  const { hash } = useLocation()
  const cache = useQueryClient()
  const navigate = useNavigate()
  const [draftToDelete, setDraftToDelete] = useState<string>()
  const record = useEventRecord(userId, slug)
  const access = useEventPermissions(userId, slug, record.data)
  const permissions = record.data?.published && !access.isError ? access.data : undefined
  const isWorkflow = !!section && workflowSections.includes(section)
  const workflow = useQuery({ queryKey: ['award-configured-workflow-module'],
    queryFn: async () => (await import('../components/ChinaAward/ConfiguredAwardWorkflow')).default,
    enabled: isWorkflow && (!record.data || (record.data.entryType === 'configured' && record.data.published)),
    staleTime: Infinity, retry: false })
  const Workflow = workflow.data
  const ownNominations = useQuery({ queryKey: [...workflowKey(userId, slug), 'mine'],
    queryFn: () => awardWorkflow.mine(slug), enabled: !!permissions && !permissions.canNominate, staleTime: 0 })
  const publication = useMutation({ mutationFn: awardDirectory.publish, onSuccess: () => cache.invalidateQueries({ queryKey: ['award-directory', userId] }) })
  const deletion = useMutation({ mutationFn: awardDirectory.deleteDraft, onSuccess: (_, event) => {
    cache.removeQueries({ queryKey: ['award-directory', userId, 'event', event.slug], exact: true })
    void cache.invalidateQueries({ queryKey: ['award-directory', userId, 'organized'] })
    navigate(viewPaths.organized, { replace: true })
  } })
  const confirmingDelete = draftToDelete === slug
  const zh = locale === 'zh'
  useEffect(() => {
    if (hash === '#timeline' && record.data) document.getElementById('timeline')?.scrollIntoView?.()
  }, [hash, record.data])
  if (record.isPending) return <main className="wrap directory"><p role="status">{zh ? '正在加载活动…' : 'Loading event…'}</p></main>
  if (!record.data) return <main className="wrap directory"><p role="alert">{zh ? '活动无法访问。' : 'This event is unavailable.'}</p><Link to={directoryPath}>{text(views.all, locale)}</Link></main>
  const event = { ...record.data, canManage: record.data.published ? permissions?.canManage === true : record.data.canManage }
  if (event.entryType === 'legacy') return <Navigate to={legacyPath} replace />
  if (section && section !== 'people' && !isWorkflow) return <Navigate to={overviewPath(event)} replace />
  if (section === 'people' || section === 'manage-nominations') {
    if (event.published && access.isPending) return <main className="wrap page"><p role="status">{zh ? '正在加载活动权限…' : 'Loading event permissions…'}</p></main>
    if (!event.canManage) return <main className="wrap page"><p role="alert">{zh ? '需要本活动的管理员权限。' : 'Event administrator access is required.'}</p></main>
  }
  const definition = event.definition
  const contacts = [
    { label: zh ? '活动负责人' : 'Award Event Coordinator', email: definition.contacts?.coordinatorEmail },
    { label: zh ? '部门邮箱' : 'Department Email', email: definition.contacts?.departmentEmail },
  ]
  const scoringEnabled = definition.scoringEnabled !== false
  const needsSharedRubric = scoringEnabled && Object.keys(definition.criteriaByType ?? {}).length > 0
  const needsVotingDates = definition.scoringEnabled != null && !definition.windows.voting
  const needsVotingRules = definition.scoringEnabled != null && !definition.voting
    && entryKinds(definition.nominationType).some(kind => !definition.votingByType?.[kind])
  const links = [
    ['nominate', zh ? '开始提名' : 'Start Your Nomination'],
    ['mine', zh ? '我的提名' : 'My Nominations'],
    ['approvals', managerApproval[locale]],
    ['browse', zh ? '浏览与投票' : 'Browse & Vote'],
    ['scoring', zh ? '委员会评分' : 'Committee Scoring'],
    ['results', scoringEnabled ? (zh ? '评分与排名' : 'Scores & Rankings') : (zh ? '投票结果' : 'Voting Results')],
    ['people', zh ? '人员与权限' : 'People & Permissions'],
    ['manage-nominations', zh ? '管理提名' : 'Manage Nominations'],
  ] as const
  const canShowLink = (path: typeof links[number][0]) => {
    if (path === 'scoring' && !scoringEnabled) return false
    if (path === 'people' && !event.published) return event.canManage
    if (path === 'mine' && !permissions?.canNominate && !ownNominations.data?.length) return false
    return canOpenWorkflow(permissions, path)
  }
  return <main className="wrap page award-detail">
    <Link className="textlink" to={event.published ? directoryPath : viewPaths.organized}>← {text(event.published ? views.all : views.organized, locale)}</Link>
    <section className={`hero event-cover ${theme(event)}`} style={backdrop(event.backgroundUrl ?? event.coverUrl)}>
      <div className="hero-copy">
        <div className="eyebrow">{definition.organizer}</div><h1>{text(definition.title, locale)}</h1>
        <p>{text(definition.summary, locale)}</p>
        <div className="hero-actions">
          <Bookmark {...{ event, locale, userId }} />
          {!event.published && event.canManage && <>
            <Link className="secondary" to={editPath(event) + (needsSharedRubric ? '#scoring' : '')}>{needsSharedRubric
              ? (zh ? '设置活动统一评分标准' : 'Set event-wide scoring criteria') : (zh ? '编辑草稿' : 'Edit draft')}</Link>
            {!needsSharedRubric && (!definition.windows.nomination
              ? <Link className="secondary" to={editPath(event) + '#timeline'}>{zh ? '设置提名时间以发布' : 'Set nomination dates to publish'}</Link>
              : needsVotingDates
                ? <Link className="secondary" to={editPath(event) + '#timeline'}>{zh ? '设置投票时间以发布' : 'Set voting dates to publish'}</Link>
                : needsVotingRules
                  ? <Link className="secondary" to={editPath(event) + '#voting'}>{zh ? '设置投票规则以发布' : 'Set voting rules to publish'}</Link>
                  : <button type="button" className="secondary" disabled={publication.isPending || confirmingDelete} onClick={() => publication.mutate(event)}>{zh ? '发布活动概览' : 'Publish event overview'}</button>)}
            <button type="button" className="secondary nomination-delete" disabled={publication.isPending || deletion.isPending}
              onClick={() => { deletion.reset(); setDraftToDelete(slug) }}>{zh ? '删除草稿' : 'Delete draft'}</button>
          </>}
        </div>
        {publication.error && <p className="form-error" role="alert">{publication.error.message}</p>}
      </div>
    </section>
    {confirmingDelete && !event.published && event.canManage && <Modal opened withinPortal={false} centered
      title={zh ? '删除活动草稿？' : 'Delete event draft?'} closeOnEscape={!deletion.isPending}
      closeOnClickOutside={!deletion.isPending} withCloseButton={!deletion.isPending}
      onClose={() => { if (!deletion.isPending) setDraftToDelete(undefined) }}>
      <p><strong>{text(definition.title, locale)}</strong></p>
      <p>{zh ? '删除后，草稿将从「我组织的活动」移除，原始记录会保留。' : 'This draft will be removed from Organized Events. Its records will be retained.'}</p>
      {deletion.error && <p className="form-error" role="alert">{deletion.error.message}</p>}
      <div className="form-actions">
        <button type="button" className="quiet" disabled={deletion.isPending} onClick={() => setDraftToDelete(undefined)}>{zh ? '取消' : 'Cancel'}</button>
        <button type="button" className="secondary nomination-delete" disabled={deletion.isPending}
          onClick={() => deletion.mutate(event)}>{zh ? '确认删除' : 'Confirm deletion'}</button>
      </div>
    </Modal>}
    <div className="event-worklinks" aria-label={zh ? '活动操作' : 'Event actions'}>
      {links.filter(([path]) => canShowLink(path)).map(([path, label]) => <Link key={path} aria-current={path === section ? 'page' : undefined}
        className="secondary" to={overviewPath(event) + '/' + path} onClick={e => showEntryNotice(e, stageNotice(event, sectionStage(path)))}>{label}</Link>)}
    </div>
    {event.published && access.isError && <p role="alert">{access.error.message} <button onClick={() => void access.refetch()}>{zh ? '重试' : 'Retry'}</button></p>}
    {section ? <Suspense key={userId + '/' + slug + '/' + section}
      fallback={<p className="event-content" role="status">{zh ? '正在加载活动…' : 'Loading event…'}</p>}>
      {section === 'people' ? <div className="event-content"><EventRoster {...{ slug, userId, locale }}
        separateVotingRoster={definition.separateVotingRoster} scoringEnabled={definition.scoringEnabled !== false} /></div> : event.published
        ? Workflow ? <Workflow {...{ event, userId, locale, section }} eventAccess={access} />
          : workflow.isError ? <p className="event-content" role="alert">{zh ? '无法加载活动页面，请刷新后重试。' : 'Unable to load this page. Refresh and try again.'}</p>
            : <p className="event-content" role="status">{zh ? '正在加载活动…' : 'Loading event…'}</p>
        : <p className="event-content">{zh ? '发布后开放活动办理。' : 'Publish this event before opening its workflows.'}</p>}
    </Suspense> : <div className="event-content">
      {definition.description && <section className="chapter"><h2>{zh ? '活动介绍' : 'Introduction'}</h2><p>{text(definition.description, locale)}</p></section>}
      <section className="chapter"><h2>{zh ? '奖项赛道' : 'Award tracks'}</h2>
        <div className="track-grid">{definition.tracks.map((track) => <article key={track.id}><h3>{text(track.name, locale)}</h3>
          {track.description && <p>{text(track.description, locale) || track.description.zh}</p>}</article>)}</div>
      </section>
      <AwardTimeline event={event} locale={locale} />
      {definition.rules && <section className="chapter"><h2>{zh ? '评选规则' : 'Award rules'}</h2><p>{text(definition.rules, locale)}</p></section>}
      <AwardRulesPreview definition={definition} locale={locale} owner={event.owner} />
      {(definition.prizes || !!event.prizeImageUrls?.length) && <section className="chapter">
        <h2>{zh ? '奖品' : 'Prize'}</h2>
        {definition.prizes && <p>{text(definition.prizes, locale)}</p>}
        {!!event.prizeImageUrls?.length && <ul className="prize-photos" aria-label={zh ? '奖品照片' : 'Prize photos'}>
          {event.prizeImageUrls.map((url, index) => <li key={url}>
            <a href={url} target="_blank" rel="noreferrer">
              <img src={url} alt={zh ? `奖品照片 ${index + 1}` : `Prize photo ${index + 1}`} loading="lazy" />
            </a>
          </li>)}
        </ul>}
      </section>}
      {contacts.some(contact => contact.email) && <section className="chapter">
        <h2>{zh ? '活动联系人' : 'Event Contacts'}</h2>
        {contacts.map(({ label, email }) => email && <p key={label}><strong>{label}</strong>{' '}
          <a className="textlink" href={'mailto:' + encodeURIComponent(email).replace('%40', '@')}>{email}</a></p>)}
      </section>}
    </div>}
  </main>
}

function Manage({ locale, userId, creatorEmail }: { locale: Locale; userId: string; creatorEmail: string }) {
  const [search] = useSearchParams()
  const slug = search.get('edit')
  const creationAccess = useCreationAccess(userId, !slug)
  const event = useQuery({
    queryKey: ['award-directory', userId, 'event', slug],
    queryFn: () => awardDirectory.get(slug ?? ''),
    enabled: Boolean(slug),
  })
  if (slug && event.isPending) return <p className="wrap" role="status">{locale === 'zh' ? '正在加载草稿…' : 'Loading draft…'}</p>
  if (slug && (!event.data?.canManage || event.data.published)) return <Navigate to={viewPaths.organized} replace />
  if (!slug && creationAccess.isPending) return <p className="wrap" role="status">{locale === 'zh' ? '正在加载活动权限…' : 'Loading event permissions…'}</p>
  if (!slug && (creationAccess.isError || creationAccess.data?.canCreate !== true)) return <Navigate to={viewPaths.organized} replace />
  return <>
    <Directory view="organized" {...{ locale, userId }} />
    <Suspense fallback={<p className="wrap" role="status">{locale === 'zh' ? '正在加载活动表单…' : 'Loading event form…'}</p>}>
      <AwardEditor key={slug ?? 'new'} event={event.data} {...{ locale, userId, creatorEmail }} />
    </Suspense>
  </>
}

function Help({ locale }: { locale: Locale }) {
  const zh = locale === 'zh'
  return <main className="wrap page"><h1>{zh ? '帮助' : 'Help'}</h1>
    <section className="event-content">
      <h2>{zh ? '如何查找活动？' : 'How do I find an event?'}</h2><p>{zh ? '在奖项活动页按名称、赛道或状态查找。' : 'Search Award Events by name, track or status.'}</p>
      <h2>{zh ? '在哪里查看关注的活动？' : 'Where are my followed events?'}</h2><p>{zh ? '点击卡片星标，再从右上角打开我关注的活动。' : 'Select the star on an event card, then open Following Events from Menu.'}</p>
    </section>
  </main>
}

export default function ChinaAward() {
  const { user, logout } = useAuthStore()
  const location = useLocation()
  const [locale, setLocale] = useState<Locale>(() => {
    try { return localStorage.getItem('china-award-language') === 'zh' ? 'zh' : 'en' } catch { return 'en' }
  })
  const [menu, setMenu] = useState(false)
  useEffect(() => {
    const title = document.title
    document.title = 'China Award'
    return () => { document.title = title }
  }, [])
  useEffect(() => {
    if (!location.hash) window.scrollTo?.(0, 0)
  }, [location.pathname, location.hash])
  if (!user) return null
  const zh = locale === 'zh'
  const common = { userId: user.id, locale }
  const sectionMatch = matchPath(directoryPath + '/e/:slug/:section?', location.pathname)
  const changeLanguage = () => {
    const next = zh ? 'en' : 'zh'
    setLocale(next)
    try { localStorage.setItem('china-award-language', next) } catch { /* The current session can still switch languages. */ }
  }
  return <div className="china-award" lang={zh ? 'zh-CN' : 'en'}>
    <header className="award-header"><div className="brandline" aria-hidden="true" /><div className="bar">
      <Link to="/" className="brand" aria-label="Bosch China Award"><img src={boschLogo} alt="Bosch" /><b>China Award</b></Link>
      <nav aria-label={zh ? '活动导航' : 'Event navigation'}>
        {sectionMatch?.params.slug ? <EventNavigation {...common} slug={sectionMatch.params.slug} section={sectionMatch.params.section} /> : <>
          <Link to={directoryPath} aria-current={location.pathname === directoryPath ? 'page' : undefined}>{text(views.all, locale)}</Link>
          <Link to={directoryPath + '/help'} aria-current={location.pathname.endsWith('/help') ? 'page' : undefined}>{zh ? '帮助' : 'Help'}</Link>
        </>}
      </nav>
      <button type="button" className="lang" onClick={changeLanguage} aria-label={zh ? 'Switch to English' : '切换到中文'}><IconGlobe size={18} />{zh ? 'EN' : '中文'}</button>
      <div className="menu-wrap" onKeyDown={(e) => { if (e.key === 'Escape') setMenu(false) }} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setMenu(false) }}>
        <button type="button" className="menu-toggle" aria-label={zh ? '菜单' : 'Menu'} aria-expanded={menu} aria-controls="award-menu" onClick={() => setMenu(!menu)}><IconMenu2 size={19} /><span>{zh ? '菜单' : 'Menu'}</span></button>
        <div className="menu-pop" id="award-menu" hidden={!menu}>
          <Link to={viewPaths.following} onClick={() => setMenu(false)}>{text(views.following, locale)}</Link>
          <Link to={viewPaths.organized} onClick={() => setMenu(false)}>{text(views.organized, locale)}</Link>
          <button type="button" onClick={() => void logout()}>{zh ? '退出登录' : 'Sign out'}</button>
        </div>
      </div>
    </div></header>
    <Routes>
      <Route path="/" element={<Directory key="home" view="all" home {...common} />} />
      <Route path={directoryPath} element={<Directory key="all" view="all" {...common} />} />
      <Route path={viewPaths.following} element={<Directory key="following" view="following" {...common} />} />
      <Route path={viewPaths.organized} element={<Directory key="organized" view="organized" {...common} />} />
      <Route path={directoryPath + '/help'} element={<Help locale={locale} />} />
      <Route path={directoryPath + '/e/:slug/:section?'} element={<Overview {...common} />} />
      <Route path={directoryPath + '/manage'} element={<Manage {...common} creatorEmail={user.email} />} />
      <Route path="*" element={<Navigate to={directoryPath} replace />} />
    </Routes>
    <footer><div className="wrap"><b>Bosch · China Award</b></div></footer>
  </div>
}

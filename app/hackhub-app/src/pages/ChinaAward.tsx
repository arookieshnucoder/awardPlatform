import { useEffect, useState } from 'react'
import { Link, matchPath, Navigate, Route, Routes, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { IconGlobe, IconMenu2, IconSearch, IconStar } from '@tabler/icons-react'
import { useAuthStore } from '../store/authStore'
import { awardDirectory, type AwardEvent, type AwardView, type Locale } from '../services/awardDirectoryService'
import { AwardReel } from '../components/ChinaAward/AwardReel'
import { AwardEditor } from '../components/ChinaAward/AwardEditor'
import { AwardRulesPreview } from '../components/ChinaAward/AwardRulesPreview'
import { AwardTimeline } from '../components/ChinaAward/AwardTimeline'
import { EventRoster } from '../components/ChinaAward/EventRoster'
import ConfiguredAwardWorkflow from '../components/ChinaAward/ConfiguredAwardWorkflow'
import { sectionStage, stageNotice } from '../components/ChinaAward/workflowStage'
import { showEntryNotice } from '../lib/entryNotice'
import { awardWorkflow, workflowKey } from '../services/configuredAwardWorkflow'
import { backdrop, directoryPath, editPath, eventPath, formatDate, legacyPath, milestones, overviewPath, statusOf, text, theme } from '../components/ChinaAward/awardPresentation'
import boschLogo from '../components/ChinaAward/assets/bosch.svg'
import './ChinaAward.css'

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

function Directory({ view, home = false, locale, userId }: {
  view: AwardView; home?: boolean; locale: Locale; userId: string
}) {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<keyof typeof statusNames>('all')
  const events = useQuery({
    queryKey: ['award-directory', userId, view],
    queryFn: () => awardDirectory.list(view),
  })
  const zh = locale === 'zh'

  const all = events.data ?? []
  const now = Date.now()
  const search = query.trim().toLocaleLowerCase()
  const matches = all.filter((event) => {
    const { definition: d } = event
    const words = [d.title.en, d.title.zh, d.organizer, ...d.tracks.flatMap(({ name }) => [name.en, name.zh])].join(' ')
    return (status === 'all' || status === statusOf(event, now)) && words.toLocaleLowerCase().includes(search)
  })
  const upcoming = all.flatMap((event) => milestones(event).map((milestone) => ({ event, ...milestone })))
    .filter(({ at }) => at >= now).sort((a, b) => a.at - b.at).slice(0, 3)

  return <main className="wrap">
    {home && <AwardReel events={all} locale={locale} />}
    <section className="directory" id="directory" aria-labelledby="award-directory-heading">
      <div className="section-head">
        <div className="title-with-count"><h2 id="award-directory-heading">{text(views[view], locale)}</h2><span className="count">{matches.length}</span></div>
        <div className="tools">
          <label className="search"><IconSearch size={18} /><input type="search" value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder={zh ? '搜索活动' : 'Search events'} aria-label={zh ? '搜索活动' : 'Search events'} /></label>
          <select aria-label={zh ? '按活动状态筛选' : 'Filter by event status'} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            {(Object.keys(statusNames) as (keyof typeof statusNames)[]).filter((key) => key !== 'draft' || view === 'organized')
              .map((key) => <option key={key} value={key}>{text(statusNames[key], locale)}</option>)}
          </select>
          {view !== 'following' && <Link className="secondary" to={directoryPath + '/manage'}>{zh ? '＋ 创建活动' : '+ Create event'}</Link>}
        </div>
      </div>
      {events.isPending && <p role="status">{zh ? '正在加载活动…' : 'Loading events…'}</p>}
      {events.isError && <p role="alert" className="empty">{zh ? '活动加载失败。' : 'Unable to load events.'} <button type="button" onClick={() => void events.refetch()}>{zh ? '重试' : 'Retry'}</button></p>}
      {!events.isPending && !events.isError && (matches.length ? <div className="cards">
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
        {(search || status !== 'all') && <button type="button" onClick={() => { setQuery(''); setStatus('all') }}>{zh ? '清除筛选' : 'Clear filters'}</button>}
      </div>)}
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

function Overview({ locale, userId }: { locale: Locale; userId: string }) {
  const { slug = '', section } = useParams()
  const { hash } = useLocation()
  const cache = useQueryClient()
  const record = useQuery({ queryKey: ['award-directory', userId, 'event', slug], queryFn: () => awardDirectory.get(slug) })
  const access = useQuery({ queryKey: [...workflowKey(userId, slug), 'access'], queryFn: () => awardWorkflow.access(slug),
    enabled: record.data?.entryType === 'configured' && record.data.published })
  const publication = useMutation({ mutationFn: awardDirectory.publish, onSuccess: () => cache.invalidateQueries({ queryKey: ['award-directory', userId] }) })
  const zh = locale === 'zh'
  useEffect(() => {
    if (hash === '#timeline' && record.data) document.getElementById('timeline')?.scrollIntoView?.()
  }, [hash, record.data])
  if (record.isPending) return <main className="wrap directory"><p role="status">{zh ? '正在加载活动…' : 'Loading event…'}</p></main>
  if (!record.data) return <main className="wrap directory"><p role="alert">{zh ? '活动无法访问。' : 'This event is unavailable.'}</p><Link to={directoryPath}>{text(views.all, locale)}</Link></main>
  const event = record.data
  if (event.entryType === 'legacy') return <Navigate to={legacyPath} replace />
  if (section && !['nominate', 'mine', 'approvals', 'browse', 'votes', 'records', 'scoring', 'results', 'people', 'manage-nominations'].includes(section)) return <Navigate to={overviewPath(event)} replace />
  if ((section === 'people' || section === 'manage-nominations') && !event.canManage) return <main className="wrap page"><p role="alert">{zh ? '需要本活动的管理员权限。' : 'Event administrator access is required.'}</p></main>
  const definition = event.definition
  const needsSharedRubric = Object.keys(definition.criteriaByType ?? {}).length > 0
  const links = [
    ['nominate', zh ? '开始提名' : 'Start Your Nomination', access.data?.canNominate],
    ['mine', zh ? '我的提名' : 'My Nominations', event.published],
    ['approvals', zh ? 'HoD 审批' : 'HoD Approvals', access.data?.canApprove],
    ['browse', zh ? '浏览与投票' : 'Browse & Vote', event.published && (access.data?.canVote || access.data?.canScore || event.canManage)],
    ['votes', zh ? '我的投票' : 'My Voting Records', access.data?.canVote],
    ['scoring', zh ? '委员会评分' : 'Committee Scoring', access.data?.canScore],
    ['results', zh ? '评分与排名' : 'Scores & Rankings', event.published && (event.canManage || access.data?.canScore)],
    ['people', zh ? '人员与权限' : 'People & Permissions', event.canManage],
    ['manage-nominations', zh ? '管理提名' : 'Manage Nominations', event.published && event.canManage],
  ] as const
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
            {!needsSharedRubric && (definition.windows.nomination
              ? <button type="button" className="secondary" disabled={publication.isPending} onClick={() => publication.mutate(event)}>{zh ? '发布活动概览' : 'Publish event overview'}</button>
              : <Link className="secondary" to={editPath(event) + '#timeline'}>{zh ? '设置提名时间以发布' : 'Set nomination dates to publish'}</Link>)}
          </>}
        </div>
        {publication.error && <p className="form-error" role="alert">{publication.error.message}</p>}
      </div>
    </section>
    <div className="event-worklinks" aria-label={zh ? '活动操作' : 'Event actions'}>
      {links.filter(([, , allowed]) => allowed).map(([path, label]) => <Link key={path} aria-current={path === section ? 'page' : undefined}
        className="secondary" to={overviewPath(event) + '/' + path} onClick={e => showEntryNotice(e, stageNotice(event, sectionStage(path)))}>{label}</Link>)}
    </div>
    {access.isError && <p role="alert">{access.error.message} <button onClick={() => void access.refetch()}>{zh ? '重试' : 'Retry'}</button></p>}
    {section ? <div key={userId + '/' + slug + '/' + section}>
      {section === 'people' ? <div className="event-content"><EventRoster {...{ slug, userId, locale }} /></div> : event.published
        ? <ConfiguredAwardWorkflow {...{ event, userId, locale, section }} />
        : <p className="event-content">{zh ? '发布后开放活动办理。' : 'Publish this event before opening its workflows.'}</p>}
    </div> : <div className="event-content">
      {definition.description && <section className="chapter"><h2>{zh ? '活动介绍' : 'Introduction'}</h2><p>{text(definition.description, locale)}</p></section>}
      <section className="chapter"><h2>{zh ? '奖项赛道' : 'Award tracks'}</h2>
        <div className="track-grid">{definition.tracks.map((track) => <article key={track.id}><h3>{text(track.name, locale)}</h3>
          {track.description && <p>{text(track.description, locale) || track.description.zh}</p>}</article>)}</div>
      </section>
      <AwardTimeline event={event} locale={locale} />
      {definition.rules && <section className="chapter"><h2>{zh ? '评选规则' : 'Award rules'}</h2><p>{text(definition.rules, locale)}</p></section>}
      <AwardRulesPreview definition={definition} locale={locale} />
      {definition.prizes && <section className="chapter"><h2>{zh ? '奖品' : 'Prize'}</h2><p>{text(definition.prizes, locale)}</p></section>}
    </div>}
  </main>
}

function Manage({ locale, userId }: { locale: Locale; userId: string }) {
  const [search] = useSearchParams()
  const slug = search.get('edit')
  const event = useQuery({
    queryKey: ['award-directory', userId, 'event', slug],
    queryFn: () => awardDirectory.get(slug ?? ''),
    enabled: Boolean(slug),
  })
  if (slug && event.isPending) return <p className="wrap" role="status">{locale === 'zh' ? '正在加载草稿…' : 'Loading draft…'}</p>
  if (slug && (!event.data?.canManage || event.data.published)) return <Navigate to={viewPaths.organized} replace />
  return <>
    <Directory view="organized" {...{ locale, userId }} />
    <AwardEditor key={slug ?? 'new'} event={event.data} {...{ locale, userId }} />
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
  const cache = useQueryClient()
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
  const sectionRoot = sectionMatch && directoryPath + '/e/' + encodeURIComponent(sectionMatch.params.slug ?? '')
  const guardEntry = (e: React.MouseEvent<HTMLAnchorElement>, section: string) => {
    const event = cache.getQueryData<AwardEvent>(['award-directory', user.id, 'event', sectionMatch?.params.slug])
    if (event?.entryType === 'configured') showEntryNotice(e, stageNotice(event, sectionStage(section)))
  }
  const changeLanguage = () => {
    const next = zh ? 'en' : 'zh'
    setLocale(next)
    try { localStorage.setItem('china-award-language', next) } catch { /* The current session can still switch languages. */ }
  }
  return <div className="china-award" lang={zh ? 'zh-CN' : 'en'}>
    <header className="award-header"><div className="brandline" aria-hidden="true" /><div className="bar">
      <Link to="/" className="brand" aria-label="Bosch China Award"><img src={boschLogo} alt="Bosch" /><b>China Award</b></Link>
      <nav aria-label={zh ? '活动导航' : 'Event navigation'}>
        {sectionRoot ? <>
          <Link to={sectionRoot} aria-current={!sectionMatch.params.section ? 'page' : undefined}>{zh ? '概览' : 'Overview'}</Link>
          <Link to={sectionRoot + '/nominate'} onClick={e => guardEntry(e, 'nominate')} aria-current={sectionMatch.params.section === 'nominate' ? 'page' : undefined}>{zh ? '提名' : 'Nomination'}</Link>
          <Link to={sectionRoot + '/browse'} onClick={e => guardEntry(e, 'browse')} aria-current={sectionMatch.params.section === 'browse' ? 'page' : undefined}>{zh ? '浏览与投票' : 'Browse & Vote'}</Link>
        </> : <>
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
      <Route path={directoryPath + '/manage'} element={<Manage {...common} />} />
      <Route path="*" element={<Navigate to={directoryPath} replace />} />
    </Routes>
    <footer><div className="wrap"><b>Bosch · China Award</b></div></footer>
  </div>
}

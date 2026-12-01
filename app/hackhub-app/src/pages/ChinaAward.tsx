import { useEffect, useState, type CSSProperties } from 'react'
import { Link, matchPath, Navigate, Route, Routes, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { IconGlobe, IconMenu2, IconSearch, IconStar } from '@tabler/icons-react'
import { useAuthStore } from '../store/authStore'
import { awardDirectory, type AwardEvent, type AwardView, type Locale } from '../services/awardDirectoryService'
import { AwardReel } from '../components/ChinaAward/AwardReel'
import { AwardEditor } from '../components/ChinaAward/AwardEditor'
import { directoryPath, editPath, eventPath, formatDate, legacyPath, milestones, overviewPath, statusOf, text, theme } from '../components/ChinaAward/awardPresentation'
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
const backdrop = (url?: string | null) => url ? { '--image': `url("${url}")` } as CSSProperties : undefined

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

function Directory({ view, home = false, locale, userId, organizer }: {
  view: AwardView; home?: boolean; locale: Locale; userId: string; organizer: boolean
}) {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<keyof typeof statusNames>('all')
  const events = useQuery({
    queryKey: ['award-directory', userId, view],
    queryFn: () => awardDirectory.list(view),
    enabled: view !== 'organized' || organizer,
  })
  const zh = locale === 'zh'
  if (view === 'organized' && !organizer) return <Navigate to={directoryPath} replace />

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
    {home && <AwardReel events={all.filter((event) => event.featuredOrder !== null)} locale={locale} />}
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
          {view === 'organized' && <Link className="secondary" to={directoryPath + '/manage'}>{zh ? '＋ 创建活动' : '+ Create event'}</Link>}
        </div>
      </div>
      {events.isPending && <p role="status">{zh ? '正在加载活动…' : 'Loading events…'}</p>}
      {events.isError && <p role="alert" className="empty">{zh ? '活动加载失败。' : 'Unable to load events.'} <button type="button" onClick={() => void events.refetch()}>{zh ? '重试' : 'Retry'}</button></p>}
      {!events.isPending && !events.isError && (matches.length ? <div className="cards">
        {matches.map((event) => {
          const current = statusOf(event, now)
          const next = milestones(event).find(({ at }) => at >= now)
          return <article className={`card ${theme(event)}`} key={event.id} style={backdrop(event.coverUrl)}>
            <div className="art" aria-hidden />
            <div className="card-body">
              <div className="card-first"><span className={`status ${current}`}>{text(statusNames[current], locale)}</span><Bookmark {...{ event, locale, userId }} /></div>
              <h3><Link className="card-title" to={eventPath(event)}>{text(event.definition.title, locale)}</Link></h3>
              <p className="meta">{event.definition.organizer} · {text(typeNames[event.definition.nominationType], locale)} · {event.definition.tracks.length}{zh ? ' 条赛道' : ' tracks'}</p>
              <div className="card-last"><span className="subtle">{next && formatDate(next.at, locale, { day: 'numeric', month: 'short' }) + ' · ' + text(next.label, locale)}</span>
                <Link className="textlink" to={eventPath(event)}>{zh ? '查看活动 →' : 'View event →'}</Link></div>
            </div>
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
  const publication = useMutation({ mutationFn: awardDirectory.publish, onSuccess: () => cache.invalidateQueries({ queryKey: ['award-directory', userId] }) })
  const zh = locale === 'zh'
  useEffect(() => {
    if (hash === '#timeline' && record.data) document.getElementById('timeline')?.scrollIntoView?.()
  }, [hash, record.data])
  if (record.isPending) return <main className="wrap directory"><p role="status">{zh ? '正在加载活动…' : 'Loading event…'}</p></main>
  if (!record.data) return <main className="wrap directory"><p role="alert">{zh ? '活动无法访问。' : 'This event is unavailable.'}</p><Link to={directoryPath}>{text(views.all, locale)}</Link></main>
  const event = record.data
  if (event.entryType === 'legacy') return <Navigate to={legacyPath} replace />
  if (section && section !== 'nominate' && section !== 'browse') return <Navigate to={overviewPath(event)} replace />
  const definition = event.definition
  const stageLinks = <div className="hero-actions">
    <Link className="cta" to={overviewPath(event) + '/nominate'}>{zh ? '开始提名' : 'Start Your Nomination'} →</Link>
    <Link className="secondary" to={overviewPath(event) + '/browse'}>{zh ? '浏览与投票' : 'Browse & Vote'} →</Link>
  </div>
  return <main className="wrap page">
    <Link className="textlink" to={event.published ? directoryPath : viewPaths.organized}>← {text(event.published ? views.all : views.organized, locale)}</Link>
    <section className={`hero event-cover ${theme(event)}`} style={backdrop(event.backgroundUrl ?? event.coverUrl)}>
      <div className="hero-copy">
        <div className="eyebrow">{definition.organizer}</div><h1>{text(definition.title, locale)}</h1>
        <p>{text(definition.summary, locale)}</p>
        <div className="hero-actions">
          <Bookmark {...{ event, locale, userId }} />
          {!event.published && event.canManage && <>
            <Link className="secondary" to={editPath(event)}>{zh ? '编辑草稿' : 'Edit draft'}</Link>
            <button type="button" className="secondary" disabled={publication.isPending} onClick={() => publication.mutate(event)}>{zh ? '发布活动概览' : 'Publish event overview'}</button>
          </>}
        </div>
        {publication.error && <p className="form-error" role="alert">{publication.error.message}</p>}
      </div>
    </section>
    {section ? <section className="event-content">
      <h2>{section === 'nominate' ? (zh ? '提名' : 'Nomination') : (zh ? '浏览与投票' : 'Browse & Vote')}</h2>
      <p className="detail-note">{zh ? '本届流程尚未启用。活动概览可查看已配置的时间和规则。' : 'This workflow is not enabled yet. View the event overview for its planned dates and rules.'}</p>
      <Link to={overviewPath(event)} className="textlink">{zh ? '返回活动概览' : 'Back to overview'}</Link>
    </section> : <div className="event-content">
      {definition.description && <section className="chapter"><h2>{zh ? '活动介绍' : 'Introduction'}</h2><p>{text(definition.description, locale)}</p></section>}
      <section className="chapter"><h2>{zh ? '奖项赛道与标准' : 'Categories & Criteria'}</h2>
        <div className="track-grid">{definition.tracks.map((track) => <article key={track.id}><h3>{text(track.name, locale)}</h3>
          {track.description && <p>{text(track.description, locale)}</p>}</article>)}</div>
      </section>
      <section className="chapter" id="timeline"><h2>{zh ? '时间线' : 'Timeline'}</h2><ul className="dates">
        {milestones(event).map(({ at, label }) => <li key={`${at}:${label.en}`}><time dateTime={new Date(at).toISOString()}>{formatDate(at, locale, undefined, definition.timezone)}</time>{text(label, locale)}</li>)}
      </ul></section>
      {definition.rules && <section className="chapter"><h2>{zh ? '评选规则' : 'Award rules'}</h2><p>{text(definition.rules, locale)}</p></section>}
      {definition.prizes && <section className="chapter"><h2>{zh ? '奖品' : 'Prize'}</h2><p>{text(definition.prizes, locale)}</p></section>}
      {event.published && stageLinks}
    </div>}
  </main>
}

function Manage({ locale, userId, organizer }: { locale: Locale; userId: string; organizer: boolean }) {
  const [search] = useSearchParams()
  const slug = search.get('edit')
  const event = useQuery({
    queryKey: ['award-directory', userId, 'event', slug],
    queryFn: () => awardDirectory.get(slug ?? ''),
    enabled: organizer && Boolean(slug),
  })
  if (!organizer) return <Navigate to={directoryPath} replace />
  if (slug && event.isPending) return <p className="wrap" role="status">{locale === 'zh' ? '正在加载草稿…' : 'Loading draft…'}</p>
  if (slug && (!event.data?.canManage || event.data.published)) return <Navigate to={viewPaths.organized} replace />
  return <>
    <Directory view="organized" {...{ locale, userId, organizer }} />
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
  const organizer = user.role === 'admin' || user.role === 'manager'
  const common = { userId: user.id, locale, organizer }
  const sectionMatch = matchPath(directoryPath + '/e/:slug/:section?', location.pathname)
  const sectionRoot = sectionMatch && directoryPath + '/e/' + encodeURIComponent(sectionMatch.params.slug ?? '')
  const changeLanguage = () => {
    const next = zh ? 'en' : 'zh'
    setLocale(next)
    try { localStorage.setItem('china-award-language', next) } catch { /* The current session can still switch languages. */ }
  }
  return <div className="china-award" lang={zh ? 'zh-CN' : 'en'}>
    <div className="brandline" />
    <header><div className="wrap bar">
      <Link to="/" className="brand"><img src={boschLogo} alt="Bosch" /><b>China Award</b></Link>
      <nav aria-label={zh ? '活动导航' : 'Event navigation'}>
        {sectionRoot ? <>
          <Link to={sectionRoot} aria-current={!sectionMatch.params.section ? 'page' : undefined}>{zh ? '概览' : 'Overview'}</Link>
          <Link to={sectionRoot + '/nominate'} aria-current={sectionMatch.params.section === 'nominate' ? 'page' : undefined}>{zh ? '提名' : 'Nomination'}</Link>
          <Link to={sectionRoot + '/browse'} aria-current={sectionMatch.params.section === 'browse' ? 'page' : undefined}>{zh ? '浏览与投票' : 'Browse & Vote'}</Link>
        </> : <>
          <Link to={directoryPath} aria-current={location.pathname === directoryPath ? 'page' : undefined}>{text(views.all, locale)}</Link>
          <Link to={directoryPath + '/help'} aria-current={location.pathname.endsWith('/help') ? 'page' : undefined}>{zh ? '帮助' : 'Help'}</Link>
        </>}
      </nav>
      <button type="button" className="lang" onClick={changeLanguage} aria-label={zh ? 'Switch to English' : '切换到中文'}><IconGlobe size={18} />{zh ? 'EN' : '中文'}</button>
      <div className="menu-wrap" onKeyDown={(e) => { if (e.key === 'Escape') setMenu(false) }} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setMenu(false) }}>
        <button type="button" className="menu-toggle" aria-expanded={menu} aria-controls="award-menu" onClick={() => setMenu(!menu)}><IconMenu2 size={19} />{zh ? '菜单' : 'Menu'}</button>
        <div className="menu-pop" id="award-menu" hidden={!menu}>
          <Link to={viewPaths.following} onClick={() => setMenu(false)}>{text(views.following, locale)}</Link>
          {organizer && <Link to={viewPaths.organized} onClick={() => setMenu(false)}>{text(views.organized, locale)}</Link>}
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

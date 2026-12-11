import { Routes, Route, Navigate, useLocation, useParams } from 'react-router-dom'
import { Alert, Container, LoadingOverlay } from '@mantine/core'
import { lazy, Suspense, useEffect, useState, type ComponentProps, type ComponentType, type ReactNode } from 'react'
import { useAuthStore } from './store/authStore'
import { RealtimeProvider } from './contexts/RealtimeContext'
import { DigitalPioneerOverview } from './pages/DigitalPioneerOverview'
import { LandingPage } from './pages/LandingPage'
import { useAwardAccess } from './hooks/useAwardAccess'
import { loginDestination } from './lib/loginDestination'
import { HackathonAccess } from './components/HackathonAccess'
import { useNominationEligibility } from './hooks/useNominationEligibility'
import { votingAccessNotice, votingEntryNotice } from './config/votingWindow'
import { loadProjectShowcase, preloadedProjectShowcase, preloadProjectShowcase } from './lib/preloadShowcase'

let preloadedAwardManagement: ComponentType | undefined
const loadAwardManagement = () => import('./pages/AwardManagement').then((module) => {
  preloadedAwardManagement = module.AwardManagement
  return { default: module.AwardManagement }
})
const LazyAwardManagement = lazy(loadAwardManagement)
function AwardManagement() {
  // An already downloaded page can mount without another Suspense fallback.
  const [Page] = useState(() => preloadedAwardManagement ?? LazyAwardManagement)
  return <Page />
}
const CreateHackathon = lazy(() => import('./pages/CreateHackathon'))
const HackathonEdit = lazy(() => import('./pages/HackathonEdit').then((module) => ({ default: module.HackathonEdit })))
const LazyProjectShowcase = lazy(loadProjectShowcase)
function ProjectShowcase(props: ComponentProps<typeof LazyProjectShowcase>) {
  const [Page] = useState(() => preloadedProjectShowcase ?? LazyProjectShowcase)
  return <Page {...props} />
}
const NominationApprovals = lazy(() => import('./pages/NominationApprovals').then((module) => ({ default: module.NominationApprovals })))
const Profile = lazy(() => import('./pages/Profile').then((module) => ({ default: module.Profile })))
const Login = lazy(() => import('./pages/Login').then((module) => ({ default: module.Login })))
const Register = lazy(() => import('./pages/Register').then((module) => ({ default: module.Register })))
const AdminUsers = lazy(() => import('./pages/AdminUsers').then((module) => ({ default: module.AdminUsers })))
const committeeLoaders = {
  judge: () => import('./pages/JudgingPanel').then((module) => ({ default: module.JudgingPanel })),
  'scoring-ranking': () => import('./pages/Leaderboard').then((module) => ({ default: module.ScoringRanking })),
  leaderboard: () => import('./pages/Leaderboard').then((module) => ({ default: module.Leaderboard })),
}
const AcceptInvitation = lazy(() => import('./pages/AcceptInvitation').then((module) => ({ default: module.AcceptInvitation })))
let chinaAwardImport: Promise<{ default: ComponentType }> | undefined
const loadChinaAward = () => chinaAwardImport ??= import('./pages/ChinaAward').catch((error: unknown) => {
  chinaAwardImport = undefined
  throw error
})

function DeferredPage({ load }: { load: () => Promise<{ default: ComponentType }> }) {
  const [Page, setPage] = useState<ComponentType>()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    void load().then(({ default: Component }) => {
      if (active) setPage(() => Component)
    }).catch(() => {
      if (active) setFailed(true)
    })
    return () => { active = false }
  }, [load])

  // Mount as soon as the module and access are ready, without a Suspense reveal delay.
  if (failed) return <Container className="dp-page" py="xl">
    <Alert color="red" role="alert">Unable to load this page. Please refresh and try again.</Alert>
  </Container>
  return Page ? <Page /> : <LoadingOverlay visible />
}

function ReviewAccess({ children }: { children: ReactNode }) {
  const { hackathonId, id } = useParams()
  if (hackathonId || id) return <HackathonAccess permission="canReview">{children}</HackathonAccess>
  return <ReviewModuleAccess>{children}</ReviewModuleAccess>
}

function ReviewModuleAccess({ children }: { children: ReactNode }) {
  const { canReview, loading } = useAwardAccess()
  if (loading) return <LoadingOverlay visible />
  return canReview ? children : <Navigate to="/projects" replace />
}

function BrowseVotingAccess({ children }: { children: ReactNode }) {
  const { user } = useAuthStore()
  const eligibility = useNominationEligibility()
  const { search } = useLocation()
  if (user?.role !== 'admin' && eligibility.isPending) return <LoadingOverlay visible />

  const notice = new URLSearchParams(search).get('view') === 'voting-records' ? votingEntryNotice : votingAccessNotice
  const message = notice(user?.role, eligibility)
  if (!message) return children

  return <Container className="dp-page" py="xl">
    <Alert color="orange" role="alert" styles={{ message: { color: 'white' } }}>{message}</Alert>
  </Container>
}

function CampaignProjectsRedirect() {
  const { id } = useParams<{ id: string }>()
  const query = new URLSearchParams(useLocation().search)
  if (id) query.set('awardId', id)
  return <Navigate to={'/projects?' + query} replace />
}

function App() {
  const location = useLocation()
  const { user, loading, initialized, initialize } = useAuthStore()
  const chinaAwardRoute = (location.pathname === '/' && location.hash !== '#overview') || /^\/award-events(?:\/|$)/.test(location.pathname)

  // Initialize auth on app start
  useEffect(() => {
    if (!initialized) {
      initialize()
    }
  }, [initialized, initialize])

  // Download route modules alongside session restoration and access checks.
  useEffect(() => {
    if (chinaAwardRoute) void loadChinaAward().catch(() => { /* The route reports load failures when rendered. */ })
    if (/^\/(awards(?:\/[^/]+)?|committee|hackathons)$/.test(location.pathname)) {
      void loadAwardManagement().catch(() => { /* The lazy route handles import failures when rendered. */ })
    }
    if (/^\/(nominate|projects)\/?$/.test(location.pathname)) preloadProjectShowcase()
    const committee = /^\/hackathons\/[^/]+\/(judge|leaderboard|scoring-ranking)\/?$/.exec(location.pathname)?.[1] as keyof typeof committeeLoaders | undefined
    if (committee) void committeeLoaders[committee]().catch(() => { /* The route reports load failures. */ })
  }, [location.pathname, chinaAwardRoute])

  // Keep the login form mounted while submitting so failed attempts retain their input.
  if (!initialized || (loading && location.pathname !== '/login')) {
    return <LoadingOverlay visible />
  }

  if (!user) {
    return (
      <Suspense fallback={<LoadingOverlay visible />}>
        <Routes>
          <Route path="/" element={<Navigate to="/login" replace />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/organization/setup" element={<Navigate to="/login" replace />} />
          <Route path="/invite/:token" element={<AcceptInvitation />} />
          <Route path="*" element={<Navigate to={`/login?redirect=${encodeURIComponent(location.pathname + location.search + location.hash)}`} replace />} />
        </Routes>
      </Suspense>
    )
  }

  if (location.pathname === '/login') return <Navigate to={loginDestination(location.search)} replace />

  if (location.pathname === '/' && location.hash === '#overview') {
    return <Navigate to="/DigitalPioneerAward#overview" replace />
  }
  if (chinaAwardRoute) {
    return <DeferredPage load={loadChinaAward} />
  }

  // Website sections share the original layout after authentication.
  if (['/DigitalPioneerAward', '/overview', '/nominate', '/projects'].includes(location.pathname)) {
    return <RealtimeProvider><LandingPage>
      <Suspense fallback={<LoadingOverlay visible />}>
        {location.pathname === '/nominate' ? <ProjectShowcase nominationMode />
          : location.pathname === '/projects' ? <BrowseVotingAccess><DeferredPage load={loadProjectShowcase} /></BrowseVotingAccess>
          : <DigitalPioneerOverview />}
      </Suspense>
    </LandingPage></RealtimeProvider>
  }

  const isParticipant = !['admin', 'manager'].includes(user.role)

  return (
    <RealtimeProvider>
      <LandingPage>
        <Suspense fallback={<LoadingOverlay visible />}>
          <Routes>
            <Route path="/DigitalPioneerAward" element={<DigitalPioneerOverview />} />
            <Route path="/overview" element={<DigitalPioneerOverview />} />
            <Route path="/committee" element={<ReviewAccess><AwardManagement /></ReviewAccess>} />
            <Route path="/awards" element={<ReviewAccess><AwardManagement /></ReviewAccess>} />
            <Route path="/awards/:id" element={<ReviewAccess><AwardManagement /></ReviewAccess>} />
            <Route path="/hackathons" element={isParticipant ? <Navigate to="/" replace /> : <AwardManagement />} />
            <Route path="/hackathons/create" element={isParticipant ? <Navigate to="/" replace /> : <CreateHackathon />} />
            <Route path="/hackathons/:id" element={isParticipant ? <Navigate to="/" replace /> : <HackathonAccess><AwardManagement /></HackathonAccess>} />
            <Route path="/hackathons/:id/edit" element={isParticipant ? <Navigate to="/" replace /> : <HackathonAccess><HackathonEdit /></HackathonAccess>} />
            <Route path="/hackathons/:id/teams" element={<CampaignProjectsRedirect />} />
            <Route path="/organizations/:orgId/hackathons/:id/teams" element={<CampaignProjectsRedirect />} />
            <Route path="/teams" element={<Navigate to="/projects" replace />} />
            <Route path="/teams/:id" element={<Navigate to="/projects" replace />} />
            <Route path="/ideas" element={<Navigate to="/projects" replace />} />
            <Route path="/hackathons/:id/ideas" element={<CampaignProjectsRedirect />} />
            <Route path="/projects" element={<BrowseVotingAccess><DeferredPage load={loadProjectShowcase} /></BrowseVotingAccess>} />
            <Route path="/nominate" element={<ProjectShowcase nominationMode />} />
            <Route path="/my-nominations" element={<NominationApprovals />} />
            <Route path="/nomination-approvals" element={<NominationApprovals reviewMode />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="/organization/setup" element={<Navigate to="/" replace />} />
            <Route path="/organizations" element={<Navigate to="/" replace />} />
            <Route path="/organizations/new" element={<Navigate to="/" replace />} />
            <Route path="/organizations/:id" element={<Navigate to="/" replace />} />
            <Route path="/admin/users" element={isParticipant ? <Navigate to="/overview" replace /> : <AdminUsers />} />
            <Route path="/admin/nominees" element={user.role === 'admin' ? <ProjectShowcase managementMode /> : <Navigate to="/projects" replace />} />
            <Route path="/admin/organizations" element={<Navigate to="/" replace />} />
            <Route path="/hackathons/:hackathonId/judge" element={<ReviewAccess><DeferredPage key="judge" load={committeeLoaders.judge} /></ReviewAccess>} />
            <Route path="/hackathons/:hackathonId/scoring-ranking" element={<ReviewAccess><DeferredPage key="scoring-ranking" load={committeeLoaders['scoring-ranking']} /></ReviewAccess>} />
            <Route path="/hackathons/:hackathonId/leaderboard" element={<ReviewAccess><DeferredPage key="leaderboard" load={committeeLoaders.leaderboard} /></ReviewAccess>} />
            <Route path="/invite/:token" element={<AcceptInvitation />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </LandingPage>
    </RealtimeProvider>
  )
}

export default App

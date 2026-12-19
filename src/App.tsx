import { Suspense, lazy } from 'react'
import { Route, Routes } from 'react-router-dom'
import { Layout } from './components/Layout'
import { RequireAuth } from './components/RequireAuth'
import { BackgroundChecks } from './components/BackgroundChecks'
import { PushSync } from './components/PushSync'
import { ReferralClaimer } from './components/ReferralClaimer'
import { useSettings } from './contexts/SettingsContext'
import { QuotaNotice, Spinner } from './components/ui'
import Home from './pages/Home'

const Search = lazy(() => import('./pages/Search'))
const UnitDetail = lazy(() => import('./pages/UnitDetail'))
const Auth = lazy(() => import('./pages/Auth'))
const Account = lazy(() => import('./pages/Account'))
const Notifications = lazy(() => import('./pages/Notifications'))
const MyData = lazy(() => import('./pages/MyData'))
const Dashboard = lazy(() => import('./pages/Dashboard'))
const UnitForm = lazy(() => import('./pages/UnitForm'))
const Compare = lazy(() => import('./pages/Compare'))
const Landing = lazy(() => import('./pages/Landing'))
const Admin = lazy(() => import('./pages/Admin'))
const PaymentsPolicy = lazy(() => import('./pages/PaymentsPolicy'))
const Rentals = lazy(() => import('./pages/Rentals'))
const PayResult = lazy(() => import('./pages/PayResult'))
const AdminArticles = lazy(() => import('./pages/AdminArticles'))
const AdminPayments = lazy(() => import('./pages/AdminPayments'))
const Promote = lazy(() => import('./pages/Promote'))
const Features = lazy(() => import('./pages/Features'))
const AdminPromo = lazy(() => import('./pages/AdminPromo'))
const AdminReferrals = lazy(() => import('./pages/AdminReferrals'))
const Invite = lazy(() => import('./pages/Invite'))
const AdminIds = lazy(() => import('./pages/AdminIds'))
const AdminShell = lazy(() => import('./components/AdminShell'))
const AdminHome = lazy(() => import('./pages/AdminHome'))
const AdminSystem = lazy(() => import('./pages/AdminSystem'))
const StaticPage = lazy(() => import('./pages/StaticPage'))
const NotFound = lazy(() => import('./pages/NotFound'))

export default function App() {
  const { quotaExceeded } = useSettings()
  return (
    <>
      <BackgroundChecks />
      <ReferralClaimer />
      <PushSync />
      <Suspense fallback={<Spinner />}>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Home />} />
            <Route path="search" element={<Search />} />
            <Route path="unit/:id" element={<UnitDetail />} />
            <Route path="login" element={<Auth />} />
            <Route path="compare" element={<Compare />} />
            <Route path="rent/:gov" element={<Landing />} />
            <Route path="rent/:gov/:type" element={<Landing />} />
            <Route path="account" element={<RequireAuth><Account /></RequireAuth>} />
            <Route path="notifications" element={<RequireAuth><Notifications /></RequireAuth>} />
            <Route path="me" element={<RequireAuth><MyData /></RequireAuth>} />
            <Route path="dashboard" element={<RequireAuth><Dashboard /></RequireAuth>} />
            <Route path="dashboard/new" element={<RequireAuth><UnitForm /></RequireAuth>} />
            <Route path="dashboard/units/:id/edit" element={<RequireAuth><UnitForm /></RequireAuth>} />
            <Route path="payments-policy" element={<PaymentsPolicy />} />
            <Route path="rentals" element={<RequireAuth><Rentals /></RequireAuth>} />
            <Route path="pay/result" element={<RequireAuth><PayResult /></RequireAuth>} />
            <Route path="plans" element={<Promote />} />
            <Route path="invite" element={<RequireAuth><Invite /></RequireAuth>} />
            <Route path="features" element={<Features />} />
            <Route path="admin" element={<RequireAuth admin><AdminShell /></RequireAuth>}>
              <Route index element={<AdminHome />} />
              <Route path="manage" element={<Admin />} />
              <Route path="articles" element={<AdminArticles />} />
              <Route path="ids" element={<AdminIds />} />
              <Route path="promo" element={<AdminPromo />} />
              <Route path="referrals" element={<AdminReferrals />} />
              <Route path="payments" element={<AdminPayments />} />
              <Route path="system" element={<AdminSystem />} />
            </Route>
            {(['about', 'terms', 'privacy', 'safety', 'contact'] as const).map((p) => <Route key={p} path={p} element={<StaticPage page={p} />} />)}
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </Suspense>
      {quotaExceeded && <div className="fixed inset-x-0 bottom-0 z-40 mx-auto max-w-xl p-4"><QuotaNotice /></div>}
    </>
  )
}

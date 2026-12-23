import { lazy, Suspense } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from './hooks/useAuth';
import AppShell from './components/layout/AppShell';
import UpdateBanner from './components/UpdateBanner';
import { ToastHost } from './components/ui/Toast';

const Login = lazy(() => import('./pages/Login'));

// 하루 이야기 전체화면은 관리자만 쓰므로 별도 청크 — 비관리자는 내려받지도 않는다.
const DayStory = lazy(() => import('./pages/DayStory'));
const Moves = lazy(() => import('./pages/Moves'));
const Timeline = lazy(() => import('./pages/Timeline'));
const TravelLogPage = lazy(() => import('./pages/TravelLog'));

export default function App() {
  const { user, loading, authError, retrying, retry, logout } = useAuth();

  if (loading) {
    return (
      <>
        <ToastHost />
        <div style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: 'center',
          height: '100dvh',
          gap: 16,
          background: 'var(--color-bg)',
        }}>
          <div style={{
            width: 48,
            height: 48,
            borderRadius: '50%',
            border: '3px solid var(--color-border)',
            borderTopColor: 'var(--color-primary)',
            animation: 'spin 0.8s linear infinite',
          }} />
          <span style={{
            fontSize: 15,
            color: 'var(--color-text-secondary)',
            fontWeight: 500,
          }}>
            불러오는 중...
          </span>
        </div>
      </>
    );
  }

  if (authError === 'banned') {
    return (
      <>
        <ToastHost />
        <div className="app-status-screen">
          <div className="app-status-card">
            <div className="app-status-icon app-status-icon-danger" aria-hidden="true">
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="9.5" />
                <path d="M5.6 5.6 18.4 18.4" />
              </svg>
            </div>
            <h1 className="app-status-title">이용이 제한된 계정이에요</h1>
            <p className="app-status-desc">자세한 내용은 관리자에게 문의해 주세요.</p>
            <button type="button" className="app-status-btn" onClick={logout}>다른 계정으로 로그인</button>
          </div>
        </div>
      </>
    );
  }

  if (authError === 'offline' && !user) {
    return (
      <>
        <ToastHost />
        <div className="app-status-screen">
          <div className="app-status-card">
            <div className="app-status-icon" aria-hidden="true">
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M2 8.82a15 15 0 0 1 4.17-2.65M10.66 5a15 15 0 0 1 11.34 3.82M16.85 11.25a10 10 0 0 1 2.22 1.68M5 12.86a10 10 0 0 1 5.17-2.69M8.53 16.11a6 6 0 0 1 6.95 0M12 20h.01" />
                <path d="m2 2 20 20" />
              </svg>
            </div>
            <h1 className="app-status-title">연결할 수 없어요</h1>
            <p className="app-status-desc">네트워크 상태를 확인한 뒤 다시 시도해 주세요.</p>
            <button type="button" className="app-status-btn" onClick={retry} disabled={retrying}>
              {retrying ? '확인 중...' : '다시 시도'}
            </button>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <ToastHost />
      {user && <UpdateBanner />}
      <Routes>
        <Route path="/login" element={user ? <Navigate to="/" replace /> : <Suspense fallback={null}><Login denied={authError === 'denied'} /></Suspense>} />
        <Route
          path="/story/:date"
          element={
            !user
              ? <Navigate to={authError === 'denied' ? '/login?denied=1' : '/login'} replace />
              : user.notesEnabled
                ? <Suspense fallback={null}><DayStory user={user} /></Suspense>
                : <Navigate to="/home" replace />
          }
        />
        <Route
          path="/moves/:date"
          element={user
            ? <Suspense fallback={null}><Moves /></Suspense>
            : <Navigate to={authError === 'denied' ? '/login?denied=1' : '/login'} replace />}
        />
        <Route
          path="/travel/:id"
          element={user
            ? <Suspense fallback={null}><TravelLogPage user={user} /></Suspense>
            : <Navigate to={authError === 'denied' ? '/login?denied=1' : '/login'} replace />}
        />
        <Route
          path="/timeline"
          element={user
            ? <Suspense fallback={null}><Timeline /></Suspense>
            : <Navigate to={authError === 'denied' ? '/login?denied=1' : '/login'} replace />}
        />
        <Route path="/*" element={user ? <AppShell user={user} onLogout={logout} /> : <Navigate to={authError === 'denied' ? '/login?denied=1' : '/login'} replace />} />
      </Routes>
    </>
  );
}

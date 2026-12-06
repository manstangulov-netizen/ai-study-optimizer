import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nProvider } from './i18n';
import { AuthProvider, RouterProvider, useAuth, useRouter } from './lib/app';
import { UiProvider, Spinner } from './components/ui';
import { Layout } from './components/Layout';
import { TaskEditorProvider } from './components/TaskForm';
import { AuthPage } from './pages/Auth';
import { Dashboard } from './pages/Dashboard';
import { TasksPage } from './pages/Tasks';
import { PlannerPage } from './pages/Planner';
import { PrioritiesPage } from './pages/Priorities';
import { AssistantPage } from './pages/Assistant';
import { SettingsPage } from './pages/Settings';
import { FocusPage } from './pages/Focus';

function Routes() {
  const { user, ready } = useAuth();
  const { path, navigate } = useRouter();
  const isAuthPage = path === '/login' || path === '/register';

  useEffect(() => {
    if (!ready) return;
    if (!user && !isAuthPage) navigate('/login', true);
    if (user && isAuthPage) navigate('/', true);
  }, [ready, user, isAuthPage, navigate]);

  if (!ready) return <div className="boot"><Spinner /></div>;
  if (!user) return isAuthPage ? <AuthPage mode={path === '/register' ? 'register' : 'login'} /> : null;

  let page;
  if (path === '/') page = <Dashboard />;
  else if (path.startsWith('/tasks')) page = <TasksPage />;
  else if (path.startsWith('/planner')) page = <PlannerPage />;
  else if (path.startsWith('/priorities')) page = <PrioritiesPage />;
  else if (path.startsWith('/assistant')) page = <AssistantPage />;
  else if (path.startsWith('/focus')) page = <FocusPage />;
  else if (path.startsWith('/settings')) page = <SettingsPage />;
  else page = <Dashboard />;

  return (
    <TaskEditorProvider>
      <Layout>{page}</Layout>
    </TaskEditorProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <RouterProvider>
        <UiProvider>
          <AuthProvider>
            <Routes />
          </AuthProvider>
        </UiProvider>
      </RouterProvider>
    </I18nProvider>
  </StrictMode>,
);

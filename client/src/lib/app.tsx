import { createContext, useCallback, useContext, useEffect, useState, type ReactNode, type MouseEvent } from 'react';
import { api } from './api';
import type { User } from './types';
import { useI18n } from '../i18n';

// ---------------- Router (History API, no page reloads) ----------------
const RouterCtx = createContext<{ path: string; search: URLSearchParams; navigate: (to: string, replace?: boolean) => void } | null>(null);

export function RouterProvider({ children }: { children: ReactNode }) {
  const [loc, setLoc] = useState(() => ({ path: window.location.pathname, search: window.location.search }));
  useEffect(() => {
    const on = () => setLoc({ path: window.location.pathname, search: window.location.search });
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  const navigate = useCallback((to: string, replace = false) => {
    if (to === window.location.pathname + window.location.search) return;
    if (replace) window.history.replaceState(null, '', to);
    else window.history.pushState(null, '', to);
    const u = new URL(to, window.location.origin);
    setLoc({ path: u.pathname, search: u.search });
    window.scrollTo({ top: 0 });
  }, []);
  return <RouterCtx.Provider value={{ path: loc.path, search: new URLSearchParams(loc.search), navigate }}>{children}</RouterCtx.Provider>;
}
export function useRouter() {
  const c = useContext(RouterCtx);
  if (!c) throw new Error('useRouter outside provider');
  return c;
}
export function Link({ to, children, className, onClick, ...rest }: { to: string; children: ReactNode; className?: string; onClick?: () => void; [k: string]: any }) {
  const { navigate } = useRouter();
  return (
    <a href={to} className={className} {...rest} onClick={(e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      onClick?.();
      navigate(to);
    }}>{children}</a>
  );
}

// ---------------- Auth / current user ----------------
interface AuthCtx {
  user: User | null;
  ready: boolean;
  setUser: (u: User | null) => void;
  logout: () => Promise<void>;
}
const AuthContext = createContext<AuthCtx | null>(null);

export function applyTheme(theme: 'dark' | 'light') {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#F6F7FB' : '#0B1020');
  try { localStorage.setItem('aso.theme', theme); } catch { /* ignore */ }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const { setLang } = useI18n();

  const setUser = useCallback((u: User | null) => {
    setUserState(u);
    if (u) {
      applyTheme(u.theme);
      setLang(u.language);
    }
  }, [setLang]);

  useEffect(() => {
    try { const th = localStorage.getItem('aso.theme'); if (th === 'light' || th === 'dark') applyTheme(th); } catch { /* ignore */ }
    api<{ user: User | null }>('/api/auth/me')
      .then((r) => setUser(r.user))
      .catch(() => setUserState(null))
      .finally(() => setReady(true));
    const onUnauth = () => setUserState(null);
    window.addEventListener('aso:unauthorized', onUnauth);
    return () => window.removeEventListener('aso:unauthorized', onUnauth);
  }, [setUser]);

  const logout = useCallback(async () => {
    try { await api('/api/auth/logout', { method: 'POST', body: {} }); } catch { /* ignore */ }
    setUserState(null);
  }, []);

  return <AuthContext.Provider value={{ user, ready, setUser, logout }}>{children}</AuthContext.Provider>;
}
export function useAuth() {
  const c = useContext(AuthContext);
  if (!c) throw new Error('useAuth outside provider');
  return c;
}

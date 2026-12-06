import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  LuBell, LuCalendarClock, LuLayoutDashboard, LuListTodo, LuLogOut, LuMoon, LuSettings, LuSparkles, LuSun, LuTarget, LuCircleAlert, LuClock, LuRefreshCw, LuTimer,
} from 'react-icons/lu';
import { useI18n, type Lang } from '../i18n';
import { Link, applyTheme, useAuth, useRouter } from '../lib/app';
import { api, invalidate, useQuery } from '../lib/api';
import { beep, claimPeriod, fmtClock, focusStore, notify, useFocus } from '../lib/focus';
import { fmtDeadline, fmtLongToday, greetingKey } from '../lib/format';
import type { User } from '../lib/types';
import { cx, IconButton, Segmented, errorText, useUi } from './ui';

export const NAV = [
  { to: '/', key: 'dashboard', icon: LuLayoutDashboard },
  { to: '/tasks', key: 'tasks', icon: LuListTodo },
  { to: '/planner', key: 'planner', icon: LuCalendarClock },
  { to: '/priorities', key: 'priorities', icon: LuTarget },
  { to: '/assistant', key: 'assistant', icon: LuSparkles },
  { to: '/focus', key: 'focus', icon: LuTimer },
  { to: '/settings', key: 'settings', icon: LuSettings },
] as const;

export function Avatar({ user, size = 36 }: { user: Pick<User, 'name' | 'avatar'>; size?: number }) {
  const initials = user.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  return user.avatar
    ? <img src={user.avatar} alt="" className="avatar" style={{ width: size, height: size }} />
    : <span className="avatar avatar-initials" style={{ width: size, height: size, fontSize: size * 0.38 }} aria-hidden>{initials}</span>;
}

export function LanguageSwitch() {
  const { lang, setLang, t } = useI18n();
  const { user, setUser } = useAuth();
  const change = async (l: Lang) => {
    setLang(l);
    if (user) {
      try { const r = await api('/api/settings/profile', { method: 'PATCH', body: { language: l } }); setUser(r.user); } catch { /* keep local choice */ }
    }
  };
  return <Segmented size="sm" ariaLabel={t('header.language')} value={lang} onChange={change} options={[{ value: 'ru', label: 'RU' }, { value: 'en', label: 'EN' }]} />;
}

function ThemeToggle() {
  const { t } = useI18n();
  const { user, setUser } = useAuth();
  const theme = user?.theme || 'dark';
  const toggle = async () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    if (user) {
      setUser({ ...user, theme: next });
      try { await api('/api/settings/profile', { method: 'PATCH', body: { theme: next } }); } catch { /* ignore */ }
    }
  };
  return <IconButton label={t('header.theme')} onClick={toggle}>{theme === 'dark' ? <LuSun /> : <LuMoon />}</IconButton>;
}

const READ_KEY = 'aso.readNotifications';
function Notifications() {
  const { t, lang } = useI18n();
  const { navigate } = useRouter();
  const { data } = useQuery<any>('/api/dashboard', ['dashboard']);
  const [open, setOpen] = useState(false);
  const [read, setRead] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(READ_KEY) || '[]'); } catch { return []; } });
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const on = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', on);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', on); document.removeEventListener('keydown', key); };
  }, [open]);
  const items: any[] = data?.notifications || [];
  const unread = items.filter((n) => !read.includes(n.id)).length;
  const markAll = () => {
    const ids = [...new Set([...read, ...items.map((n) => n.id)])].slice(-200);
    setRead(ids);
    try { localStorage.setItem(READ_KEY, JSON.stringify(ids)); } catch { /* ignore */ }
  };
  return (
    <div className="notif" ref={ref}>
      <IconButton label={t('header.notifications')} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <LuBell />
        {unread > 0 && <span className="notif-dot">{unread > 9 ? '9+' : unread}</span>}
      </IconButton>
      {open && (
        <div className="popover notif-pop" role="dialog" aria-label={t('header.notifications')}>
          <div className="popover-head">
            <b>{t('header.notifications')}</b>
            {items.length > 0 && <button className="link-btn" onClick={markAll}>{t('header.markAllRead')}</button>}
          </div>
          {items.length === 0 && <p className="muted pad">{t('header.noNotifications')}</p>}
          <ul>
            {items.map((n) => (
              <li key={n.id}>
                <button className={cx('notif-item', !read.includes(n.id) && 'unread')} onClick={() => { setOpen(false); navigate(n.kind === 'plan_outdated' ? '/planner' : '/tasks'); }}>
                  <span className={cx('notif-ic', n.kind)}>{n.kind === 'overdue' ? <LuCircleAlert /> : n.kind === 'due_soon' ? <LuClock /> : <LuRefreshCw />}</span>
                  <span>
                    {n.kind === 'overdue' && t('header.notifOverdue', { title: n.title })}
                    {n.kind === 'due_soon' && t('header.notifDueSoon', { title: n.title })}
                    {n.kind === 'plan_outdated' && t('header.notifPlanOutdated')}
                    {n.deadline && <small className="muted">{fmtDeadline(n.deadline, lang, t)} · {t(`subjects.${n.subject}`)}</small>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function UserMenu() {
  const { t } = useI18n();
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const on = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', on);
    return () => document.removeEventListener('mousedown', on);
  }, [open]);
  if (!user) return null;
  return (
    <div className="user-menu" ref={ref}>
      <button className="avatar-btn" onClick={() => setOpen((o) => !o)} aria-label={t('header.profile')} aria-expanded={open}><Avatar user={user} /></button>
      {open && (
        <div className="popover menu-pop" role="menu">
          <div className="menu-user"><b>{user.name}</b><span className="muted small">{user.email}</span></div>
          <Link to="/settings" className="menu-item" role="menuitem" onClick={() => setOpen(false)}><LuSettings /> {t('nav.settings')}</Link>
          <button className="menu-item" role="menuitem" onClick={logout}><LuLogOut /> {t('common.signOut')}</button>
        </div>
      )}
    </div>
  );
}

/** Runs the Pomodoro timer on every page: logs finished focus periods, starts the break, updates the tab title. */
function FocusEngine() {
  const { t } = useI18n();
  const { toast } = useUi();
  const st = useFocus();
  const [, tick] = useState(0);
  useEffect(() => {
    if (st.endsAt === null) return;
    const id = setInterval(async () => {
      tick((n) => n + 1);
      const cur = focusStore.get();
      if (cur.endsAt === null || Date.now() < cur.endsAt) return;
      if (cur.mode === 'work') {
        const { periodId, taskId, workMin } = cur;
        focusStore.switchTo('break');
        focusStore.start();
        beep();
        notify(t('focus.doneTitle'), t('focus.doneBody', { min: workMin }));
        if (!claimPeriod(periodId)) return;
        try {
          await api('/api/focus', { method: 'POST', body: { taskId, minutes: workMin } }).catch((e) => {
            if (taskId && e?.status === 404) return api('/api/focus', { method: 'POST', body: { taskId: null, minutes: workMin } });
            throw e;
          });
          invalidate('focus');
          toast(t('focus.saved', { min: workMin }));
        } catch (e) { toast(errorText(e, t), 'error'); }
      } else {
        focusStore.switchTo('work');
        beep();
        notify(t('focus.breakOverTitle'), t('focus.breakOverBody'));
        toast(t('focus.breakOverTitle'), 'info');
      }
    }, 1000);
    return () => clearInterval(id);
  }, [st.endsAt, t, toast]);
  useEffect(() => {
    const base = 'AI STUDY OPTIMIZER';
    document.title = st.endsAt !== null ? `${fmtClock(focusStore.remaining())} · ${t(st.mode === 'work' ? 'focus.work' : 'focus.break')}` : base;
  });
  return null;
}

function FocusPill() {
  const { t } = useI18n();
  const { path } = useRouter();
  const st = useFocus();
  if (st.endsAt === null || path.startsWith('/focus')) return null;
  return (
    <Link to="/focus" className={cx('focus-pill', st.mode === 'break' && 'is-break')} aria-label={t('nav.focus')}>
      <LuTimer aria-hidden /> {fmtClock(focusStore.remaining())}
    </Link>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { t, lang } = useI18n();
  const { user } = useAuth();
  const { path } = useRouter();
  const ai = useQuery<{ configured: boolean; model: string | null }>('/api/ai/status', []);
  const active = (to: string) => (to === '/' ? path === '/' : path.startsWith(to));
  const isChat = path.startsWith('/assistant');
  return (
    <div className={cx('shell', isChat && 'shell-chat')}>
      <aside className="sidebar" aria-label="Main">
        <Link to="/" className="brand">
          <span className="brand-mark" aria-hidden>
            <svg viewBox="0 0 64 64" width="34" height="34"><defs><linearGradient id="bm" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#8B5CF6" /><stop offset="1" stopColor="#3B82F6" /></linearGradient></defs><rect width="64" height="64" rx="16" fill="url(#bm)" /><path d="M20 42 L32 18 L44 42 M25 34 H39" stroke="#fff" strokeWidth="5" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </span>
          <span className="brand-text"><b>AI STUDY</b><b>OPTIMIZER</b></span>
        </Link>
        <nav className="nav">
          {NAV.map(({ to, key, icon: Icon }) => (
            <Link key={to} to={to} className={cx('nav-item', active(to) && 'active')} aria-current={active(to) ? 'page' : undefined}>
              <Icon aria-hidden /> <span>{t(`nav.${key}`)}</span>
            </Link>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className={cx('ai-pill', ai.data?.configured ? 'on' : 'off')}>
            <span className="ai-dot" aria-hidden />
            {ai.data?.configured ? t('assistant.providerInfo', { model: ai.data.model || '' }) : t('assistant.notConfiguredTitle')}
          </div>
          <p className="slogan">{t('app.slogan')}</p>
        </div>
      </aside>

      <div className="main-col">
        <header className="topbar">
          <div className="topbar-left">
            <Link to="/" className="brand-mobile" aria-label={t('app.name')}>
              <svg viewBox="0 0 64 64" width="30" height="30" aria-hidden><rect width="64" height="64" rx="16" fill="#8B5CF6" /><path d="M20 42 L32 18 L44 42 M25 34 H39" stroke="#fff" strokeWidth="5" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </Link>
            <div className="greeting">
              <b>{t(greetingKey(), { name: user?.name.split(' ')[0] || '' })}</b>
              <span className="muted small">{fmtLongToday(lang)}</span>
            </div>
          </div>
          <div className="topbar-right">
            <FocusPill />
            <LanguageSwitch />
            <ThemeToggle />
            <Notifications />
            <UserMenu />
          </div>
        </header>
        <main className="content" id="main">{children}</main>
      </div>

      <FocusEngine />
      <nav className="bottom-nav" aria-label="Mobile">
        {NAV.slice(0, 5).map(({ to, key, icon: Icon }) => (
          <Link key={to} to={to} className={cx('bn-item', active(to) && 'active')} aria-current={active(to) ? 'page' : undefined}>
            <Icon aria-hidden /><span>{t(`navShort.${key}`)}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}

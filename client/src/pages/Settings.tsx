import { useRef, useState, type FormEvent } from 'react';
import { LuLogOut, LuMoon, LuSun, LuTrash2, LuUpload, LuDatabase } from 'react-icons/lu';
import { useI18n } from '../i18n';
import { api, invalidate, invalidateTaskData, useQuery } from '../lib/api';
import { applyTheme, useAuth } from '../lib/app';
import { Avatar } from '../components/Layout';
import { WeekSchedule } from '../components/WeekSchedule';
import { AiCard } from '../components/AiCard';
import { Button, Card, Field, Input, PageHeader, Segmented, Select, errorText, fieldErrors, useUi } from '../components/ui';

function resizeImage(file: File, size = 160): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = c.height = size;
      const ctx = c.getContext('2d')!;
      const s = Math.min(img.width, img.height);
      ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
    img.src = url;
  });
}

export function SettingsPage() {
  const { t } = useI18n();
  return (
    <div className="page settings">
      <PageHeader title={t('settings.title')} subtitle={t('settings.subtitle')} />
      <Card title={t('week.title')} subtitle={t('week.subtitle')} className="week-card"><WeekSchedule /></Card>
      <div className="settings-grid">
        <ProfileCard />
        <AiCard />
        <AppearanceCard />
        <DataCard />
        <AccountCard />
      </div>
    </div>
  );
}

function ProfileCard() {
  const { t, setLang } = useI18n();
  const { user, setUser } = useAuth();
  const { toast } = useUi();
  const [f, setF] = useState({ name: user!.name, email: user!.email, grade: user!.grade ? String(user!.grade) : '', language: user!.language, timezone: user!.timezone });
  const [avatar, setAvatar] = useState<string | null>(user!.avatar);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const zones = (() => { try { return (Intl as any).supportedValuesOf('timeZone') as string[]; } catch { return [user!.timezone]; } })();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const r = await api('/api/settings/profile', { method: 'PATCH', body: { ...f, grade: f.grade ? Number(f.grade) : null, avatar } });
      setUser(r.user);
      setLang(r.user.language);
      setErrors({});
      toast(t('settings.profileSaved'));
      invalidate('dashboard');
    } catch (err) {
      const fe = fieldErrors(err, t);
      setErrors(fe);
      if (!Object.keys(fe).length) toast(errorText(err, t), 'error');
    } finally { setBusy(false); }
  };

  return (
    <Card title={t('settings.profile')}>
      <form onSubmit={submit} className="stack" noValidate>
        <div className="avatar-row">
          <Avatar user={{ name: f.name || '?', avatar }} size={64} />
          <div className="row gap-sm wrap">
            <Button type="button" size="sm" icon={<LuUpload />} onClick={() => fileRef.current?.click()}>{t('settings.changeAvatar')}</Button>
            {avatar && <Button type="button" size="sm" variant="ghost" onClick={() => setAvatar(null)}>{t('settings.removeAvatar')}</Button>}
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                if (!file.type.startsWith('image/')) { toast(t('settings.avatarTooBig'), 'error'); return; }
                try { setAvatar(await resizeImage(file)); } catch { toast(t('errors.AVATAR_INVALID'), 'error'); }
              }} />
          </div>
        </div>
        <Field label={t('settings.name')} error={errors.name} htmlFor="p-name"><Input id="p-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={60} /></Field>
        <Field label={t('settings.email')} error={errors.email} htmlFor="p-email"><Input id="p-email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <div className="row-2">
          <Field label={t('settings.grade')} htmlFor="p-grade">
            <Select id="p-grade" value={f.grade} onChange={(e) => setF({ ...f, grade: e.target.value })}>
              <option value="">{t('auth.gradeAny')}</option>
              {[7, 8, 9, 10, 11].map((g) => <option key={g} value={g}>{g}</option>)}
            </Select>
          </Field>
          <Field label={t('settings.language')} htmlFor="p-lang">
            <Select id="p-lang" value={f.language} onChange={(e) => setF({ ...f, language: e.target.value as 'ru' | 'en' })}>
              <option value="ru">Русский</option>
              <option value="en">English</option>
            </Select>
          </Field>
        </div>
        <Field label={t('settings.timezone')} error={errors.timezone} htmlFor="p-tz">
          <Select id="p-tz" value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })}>
            {(zones.includes(f.timezone) ? zones : [f.timezone, ...zones]).map((z) => <option key={z} value={z}>{z}</option>)}
          </Select>
        </Field>
        <div className="row end"><Button variant="primary" type="submit" loading={busy}>{t('common.save')}</Button></div>
      </form>
    </Card>
  );
}

function AppearanceCard() {
  const { t } = useI18n();
  const { user, setUser } = useAuth();
  const { toast } = useUi();
  const change = async (theme: 'dark' | 'light') => {
    applyTheme(theme);
    setUser({ ...user!, theme });
    try { await api('/api/settings/profile', { method: 'PATCH', body: { theme } }); toast(t('common.saved')); }
    catch (e) { toast(errorText(e, t), 'error'); }
  };
  return (
    <Card title={t('settings.appearance')} subtitle={t('settings.themeHint')}>
      <Segmented ariaLabel={t('settings.appearance')} value={user!.theme} onChange={change} options={[
        { value: 'dark', label: <><LuMoon aria-hidden /> {t('settings.themeDark')}</> },
        { value: 'light', label: <><LuSun aria-hidden /> {t('settings.themeLight')}</> },
      ]} />
    </Card>
  );
}

function DataCard() {
  const { t } = useI18n();
  const { toast, confirm } = useUi();
  const dash = useQuery<{ hasDemo: boolean }>('/api/dashboard', ['dashboard']);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setBusy(true);
    try { await api('/api/demo', { method: 'POST', body: {} }); toast(t('dashboard.demoLoaded')); invalidateTaskData(); }
    catch (e) { toast(errorText(e, t), 'error'); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!(await confirm({ title: t('settings.demoRemove'), text: t('settings.demoRemoveConfirm'), danger: true, confirmLabel: t('common.delete') }))) return;
    setBusy(true);
    try { await api('/api/demo', { method: 'DELETE' }); toast(t('settings.demoRemoved')); invalidateTaskData(); }
    catch (e) { toast(errorText(e, t), 'error'); } finally { setBusy(false); }
  };
  return (
    <Card title={t('settings.demoTitle')} subtitle={t('settings.demoText')}>
      {dash.data?.hasDemo
        ? <Button variant="danger" icon={<LuTrash2 />} loading={busy} onClick={remove}>{t('settings.demoRemove')}</Button>
        : <Button icon={<LuDatabase />} loading={busy} onClick={load}>{t('dashboard.loadDemo')}</Button>}
    </Card>
  );
}

function AccountCard() {
  const { t } = useI18n();
  const { logout, setUser } = useAuth();
  const { toast, confirm } = useUi();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const change = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const fe: Record<string, string> = {};
    if (!cur) fe.currentPassword = t('errors.WRONG_PASSWORD');
    if (next.length < 8) fe.newPassword = t('errors.PASSWORD_TOO_SHORT');
    else if (!/[A-Za-zА-Яа-яЁё]/.test(next) || !/\d/.test(next)) fe.newPassword = t('errors.PASSWORD_WEAK');
    setErrors(fe);
    if (Object.keys(fe).length) return;
    setBusy(true);
    try {
      await api('/api/settings/password', { method: 'POST', body: { currentPassword: cur, newPassword: next } });
      toast(t('settings.passwordChanged')); setCur(''); setNext('');
    } catch (err) {
      const f = fieldErrors(err, t);
      setErrors(f);
      if (!Object.keys(f).length) toast(errorText(err, t), 'error');
    } finally { setBusy(false); }
  };

  const del = async () => {
    const pw = await confirm({ title: t('settings.deleteAccount'), text: t('settings.deleteAccountText'), danger: true, confirmLabel: t('settings.deleteAccount'), input: { label: t('settings.deleteAccountConfirm'), type: 'password' } });
    if (!pw) return;
    try { await api('/api/settings/account', { method: 'DELETE', body: { password: pw } }); toast(t('settings.accountDeleted')); setUser(null); }
    catch (e) { toast(errorText(e, t), 'error'); }
  };

  return (
    <Card title={t('settings.account')}>
      <form onSubmit={change} className="stack" noValidate>
        <h3 className="h-sm">{t('settings.changePassword')}</h3>
        <Field label={t('settings.currentPassword')} error={errors.currentPassword} htmlFor="ac-cur"><Input id="ac-cur" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
        <Field label={t('settings.newPassword')} error={errors.newPassword} hint={t('auth.passwordHint')} htmlFor="ac-new"><Input id="ac-new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
        <div className="row end"><Button type="submit" loading={busy}>{t('settings.changePassword')}</Button></div>
      </form>
      <hr className="sep" />
      <div className="row between wrap gap">
        <span className="muted small">{t('settings.signOutText')}</span>
        <Button icon={<LuLogOut />} onClick={logout}>{t('common.signOut')}</Button>
      </div>
      <hr className="sep" />
      <div className="danger-zone">
        <div><b>{t('settings.deleteAccount')}</b><p className="muted small">{t('settings.deleteAccountText')}</p></div>
        <Button variant="danger" icon={<LuTrash2 />} onClick={del}>{t('settings.deleteAccount')}</Button>
      </div>
    </Card>
  );
}

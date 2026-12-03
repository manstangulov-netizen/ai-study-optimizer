import { useState, type FormEvent } from 'react';
import { LuCalendarClock, LuSparkles, LuTarget, LuEye, LuEyeOff } from 'react-icons/lu';
import { useI18n } from '../i18n';
import { api } from '../lib/api';
import { Link, useAuth, useRouter } from '../lib/app';
import { Button, Field, Input, Select, errorText, fieldErrors } from '../components/ui';
import { LanguageSwitch } from '../components/Layout';

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const { t, lang } = useI18n();
  const { setUser } = useAuth();
  const { navigate } = useRouter();
  const [f, setF] = useState({ name: '', email: '', password: '', grade: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const reg = mode === 'register';
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { setF((s) => ({ ...s, [k]: e.target.value })); setErrors((x) => ({ ...x, [k]: '' })); };

  const validate = () => {
    const e: Record<string, string> = {};
    if (reg && f.name.trim().length < 2) e.name = t('errors.NAME_TOO_SHORT');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) e.email = t('errors.EMAIL_INVALID');
    if (reg) {
      if (f.password.length < 8) e.password = t('errors.PASSWORD_TOO_SHORT');
      else if (!/[A-Za-zА-Яа-яЁё]/.test(f.password) || !/\d/.test(f.password)) e.password = t('errors.PASSWORD_WEAK');
    } else if (!f.password) e.password = t('errors.PASSWORD_TOO_SHORT');
    return e;
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (busy) return;
    const e = validate();
    setErrors(e);
    setFormError('');
    if (Object.keys(e).length) return;
    setBusy(true);
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    try {
      const r = reg
        ? await api('/api/auth/register', { method: 'POST', body: { name: f.name.trim(), email: f.email.trim(), password: f.password, grade: f.grade ? Number(f.grade) : null, language: lang, timezone } })
        : await api('/api/auth/login', { method: 'POST', body: { email: f.email.trim(), password: f.password, timezone } });
      setUser(r.user);
      navigate('/', true);
    } catch (err) {
      const fe = fieldErrors(err, t);
      setErrors(fe);
      if (!Object.keys(fe).length) setFormError(errorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth">
      <div className="auth-hero">
        <div className="auth-brand">
          <svg viewBox="0 0 64 64" width="44" height="44" aria-hidden><defs><linearGradient id="ag" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#8B5CF6" /><stop offset="1" stopColor="#3B82F6" /></linearGradient></defs><rect width="64" height="64" rx="16" fill="url(#ag)" /><path d="M20 42 L32 18 L44 42 M25 34 H39" stroke="#fff" strokeWidth="5" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <b>AI STUDY OPTIMIZER</b>
        </div>
        <h1 className="auth-slogan">{t('app.slogan')}</h1>
        <ul className="auth-features">
          <li><LuCalendarClock aria-hidden /> {t('auth.feature1')}</li>
          <li><LuTarget aria-hidden /> {t('auth.feature2')}</li>
          <li><LuSparkles aria-hidden /> {t('auth.feature3')}</li>
        </ul>
        <div className="auth-glow" aria-hidden />
      </div>
      <div className="auth-panel">
        <div className="auth-lang"><LanguageSwitch /></div>
        <form className="auth-card" onSubmit={submit} noValidate>
          <h2>{t(reg ? 'auth.registerTitle' : 'auth.loginTitle')}</h2>
          <p className="muted">{t(reg ? 'auth.registerSubtitle' : 'auth.loginSubtitle')}</p>
          {formError && <div className="error-box" role="alert">{formError}</div>}
          {reg && (
            <Field label={t('auth.name')} error={errors.name} htmlFor="a-name">
              <Input id="a-name" value={f.name} onChange={set('name')} autoComplete="name" maxLength={60} autoFocus />
            </Field>
          )}
          <Field label={t('auth.email')} error={errors.email} htmlFor="a-email">
            <Input id="a-email" type="email" value={f.email} onChange={set('email')} autoComplete="email" autoFocus={!reg} />
          </Field>
          <Field label={t('auth.password')} error={errors.password} hint={reg ? t('auth.passwordHint') : undefined} htmlFor="a-pass">
            <div className="pw-wrap">
              <Input id="a-pass" type={show ? 'text' : 'password'} value={f.password} onChange={set('password')} autoComplete={reg ? 'new-password' : 'current-password'} />
              <button type="button" className="pw-eye" onClick={() => setShow((s) => !s)} aria-label={t('auth.password')}>{show ? <LuEyeOff /> : <LuEye />}</button>
            </div>
          </Field>
          {reg && (
            <Field label={<>{t('auth.grade')} <span className="muted small">({t('common.optional')})</span></>} htmlFor="a-grade">
              <Select id="a-grade" value={f.grade} onChange={set('grade')}>
                <option value="">{t('auth.gradeAny')}</option>
                {[7, 8, 9, 10, 11].map((g) => <option key={g} value={g}>{g}</option>)}
              </Select>
            </Field>
          )}
          <Button variant="primary" size="lg" type="submit" loading={busy} className="w-full">{t(reg ? 'auth.signUp' : 'auth.signIn')}</Button>
          <p className="auth-switch muted">
            {t(reg ? 'auth.haveAccount' : 'auth.noAccount')}{' '}
            <Link to={reg ? '/login' : '/register'}>{t(reg ? 'auth.toLogin' : 'auth.toRegister')}</Link>
          </p>
        </form>
      </div>
    </div>
  );
}

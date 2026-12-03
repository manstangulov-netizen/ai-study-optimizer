import {
  createContext, useCallback, useContext, useEffect, useId, useRef, useState,
  type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { LuCircleAlert, LuCircleCheck, LuInfo, LuLoader, LuX } from 'react-icons/lu';
import { useI18n } from '../i18n';
import { ApiError } from '../lib/api';
import { SUBJECT_COLORS } from '../lib/types';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

// ---------------- Button ----------------
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle';
export function Button({ variant = 'secondary', size = 'md', loading, icon, children, className, disabled, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; loading?: boolean; icon?: ReactNode }) {
  return (
    <button {...rest} disabled={disabled || loading} className={cx('btn', `btn-${variant}`, `btn-${size}`, className)} aria-busy={loading || undefined}>
      {loading ? <LuLoader className="spin" aria-hidden /> : icon}
      {children && <span>{children}</span>}
    </button>
  );
}
export function IconButton({ label, children, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button {...rest} className={cx('icon-btn', className)} aria-label={label} title={label}>
      {children}
    </button>
  );
}
export const Spinner = ({ label }: { label?: string }) => (
  <span className="spinner-wrap" role="status"><LuLoader className="spin" aria-hidden />{label && <span>{label}</span>}</span>
);

// ---------------- Form fields ----------------
export function Field({ label, error, hint, children, htmlFor, className }: { label?: ReactNode; error?: string | null; hint?: ReactNode; children: ReactNode; htmlFor?: string; className?: string }) {
  return (
    <div className={cx('field', error && 'has-error', className)}>
      {label && <label htmlFor={htmlFor}>{label}</label>}
      {children}
      {error ? <p className="field-error" role="alert">{error}</p> : hint ? <p className="field-hint">{hint}</p> : null}
    </div>
  );
}
export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx('input', p.className)} />;
export const Textarea = (p: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx('input', 'textarea', p.className)} />;
export const Select = ({ children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => (
  <div className="select-wrap"><select {...p} className={cx('input', 'select', p.className)}>{children}</select></div>
);

export function Segmented<T extends string>({ value, onChange, options, ariaLabel, size = 'md' }:
  { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; ariaLabel: string; size?: 'sm' | 'md' }) {
  return (
    <div className={cx('segmented', size === 'sm' && 'segmented-sm')} role="tablist" aria-label={ariaLabel}>
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={value === o.value} className={cx(value === o.value && 'active')} onClick={() => onChange(o.value)} type="button">
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------------- Badges ----------------
export function Badge({ tone = 'neutral', children, className }: { tone?: 'neutral' | 'purple' | 'blue' | 'success' | 'warning' | 'danger'; children: ReactNode; className?: string }) {
  return <span className={cx('badge', `badge-${tone}`, className)}>{children}</span>;
}
export function SubjectTag({ subject, compact }: { subject: string; compact?: boolean }) {
  const { t } = useI18n();
  return (
    <span className={cx('subject-tag', compact && 'compact')}>
      <i style={{ background: SUBJECT_COLORS[subject] || '#94A3B8' }} aria-hidden />
      {t(`subjects.${subject}`)}
    </span>
  );
}
export const PriorityBadge = ({ p }: { p: string }) => {
  const { t } = useI18n();
  return <Badge tone={p === 'high' ? 'danger' : p === 'medium' ? 'warning' : 'neutral'}>{t(`priority.${p}`)}</Badge>;
};

// ---------------- Skeleton / Empty ----------------
export const Skeleton = ({ h = 16, w = '100%', r = 8, className }: { h?: number; w?: number | string; r?: number; className?: string }) =>
  <div className={cx('skeleton', className)} style={{ height: h, width: w, borderRadius: r }} aria-hidden />;

export function EmptyState({ icon, title, text, action }: { icon: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon" aria-hidden>{icon}</div>
      <h3>{title}</h3>
      {text && <p>{text}</p>}
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: ApiError | null; onRetry?: () => void }) {
  const { t } = useI18n();
  if (!error) return null;
  return (
    <div className="error-box" role="alert">
      <LuCircleAlert aria-hidden />
      <span>{errorText(error, t)}</span>
      {onRetry && <Button size="sm" variant="ghost" onClick={onRetry}>{t('common.retry')}</Button>}
    </div>
  );
}
export function errorText(e: unknown, t: (k: string) => string) {
  const code = e instanceof ApiError ? e.code : 'generic';
  const s = t(`errors.${code}`);
  return s.startsWith('errors.') ? t('errors.generic') : s;
}
/** Maps server field errors (codes) to translated messages. */
export function fieldErrors(e: unknown, t: (k: string) => string): Record<string, string> {
  if (!(e instanceof ApiError) || !e.fields) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(e.fields)) {
    const s = t(`errors.${v}`);
    out[k] = s.startsWith('errors.') ? t('errors.VALIDATION_ERROR') : s;
  }
  return out;
}

// ---------------- Modal ----------------
export function Modal({ open, onClose, title, children, footer, size = 'md' }:
  { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' | 'lg' }) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab' && ref.current) {
        const f = ref.current.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('no-scroll');
    setTimeout(() => {
      const el = ref.current?.querySelector<HTMLElement>('[autofocus], input, select, textarea, button:not(.modal-x)');
      el?.focus();
    }, 30);
    return () => { document.removeEventListener('keydown', onKey); document.body.classList.remove('no-scroll'); prev?.focus?.(); };
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={cx('modal', `modal-${size}`)} role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref}>
        <div className="modal-head">
          <h2 id={titleId}>{title}</h2>
          <IconButton label={t('common.close')} className="modal-x" onClick={onClose}><LuX /></IconButton>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

// ---------------- Toasts & confirm ----------------
interface Toast { id: number; tone: 'success' | 'error' | 'info'; text: string; action?: { label: string; onClick: () => void } }
interface ConfirmOpts { title: string; text?: string; confirmLabel?: string; danger?: boolean; input?: { label: string; type?: string } }
interface UiCtx {
  toast: (text: string, tone?: Toast['tone'], action?: Toast['action']) => void;
  confirm: (o: ConfirmOpts) => Promise<false | string>;
}
const UiContext = createContext<UiCtx | null>(null);
export const useUi = () => {
  const c = useContext(UiContext);
  if (!c) throw new Error('useUi outside provider');
  return c;
};

export function UiProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [dlg, setDlg] = useState<(ConfirmOpts & { resolve: (v: false | string) => void }) | null>(null);
  const [inputVal, setInputVal] = useState('');
  const idRef = useRef(0);

  const toast = useCallback<UiCtx['toast']>((text, tone = 'success', action) => {
    const id = ++idRef.current;
    setToasts((ts) => [...ts.slice(-3), { id, tone, text, action }]);
    setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== id)), action ? 8000 : 4000);
  }, []);
  const confirm = useCallback<UiCtx['confirm']>((o) => new Promise((resolve) => { setInputVal(''); setDlg({ ...o, resolve }); }), []);
  const close = (v: false | string) => { dlg?.resolve(v); setDlg(null); };

  return (
    <UiContext.Provider value={{ toast, confirm }}>
      {children}
      {createPortal(
        <div className="toasts" aria-live="polite">
          {toasts.map((x) => (
            <div key={x.id} className={cx('toast', `toast-${x.tone}`)} role={x.tone === 'error' ? 'alert' : 'status'}>
              {x.tone === 'success' ? <LuCircleCheck aria-hidden /> : x.tone === 'error' ? <LuCircleAlert aria-hidden /> : <LuInfo aria-hidden />}
              <span>{x.text}</span>
              {x.action && <button className="toast-action" onClick={() => { x.action!.onClick(); setToasts((ts) => ts.filter((y) => y.id !== x.id)); }}>{x.action.label}</button>}
              <button className="toast-x" aria-label={t('common.close')} onClick={() => setToasts((ts) => ts.filter((y) => y.id !== x.id))}><LuX /></button>
            </div>
          ))}
        </div>,
        document.body,
      )}
      <Modal
        open={!!dlg}
        size="sm"
        onClose={() => close(false)}
        title={dlg?.title}
        footer={
          <>
            <Button variant="ghost" onClick={() => close(false)}>{t('common.cancel')}</Button>
            <Button variant={dlg?.danger ? 'danger' : 'primary'} disabled={!!dlg?.input && !inputVal} onClick={() => close(dlg?.input ? inputVal : 'ok')}>
              {dlg?.confirmLabel || t('common.confirm')}
            </Button>
          </>
        }
      >
        {dlg?.text && <p className="muted">{dlg.text}</p>}
        {dlg?.input && (
          <Field label={dlg.input.label} htmlFor="confirm-input">
            <Input id="confirm-input" type={dlg.input.type || 'text'} value={inputVal} onChange={(e) => setInputVal(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && inputVal) close(inputVal); }} autoComplete="off" />
          </Field>
        )}
      </Modal>
    </UiContext.Provider>
  );
}

export function Card({ title, actions, children, className, subtitle }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('card', className)}>
      {(title || actions) && (
        <header className="card-head">
          <div>
            {title && <h2 className="card-title">{title}</h2>}
            {subtitle && <p className="card-sub">{subtitle}</p>}
          </div>
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

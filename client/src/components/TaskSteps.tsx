import { useEffect, useState, type FormEvent } from 'react';
import { LuSparkles, LuPlus, LuTrash2, LuPencil, LuCheck, LuX, LuListChecks } from 'react-icons/lu';
import { useI18n } from '../i18n';
import { api, invalidate } from '../lib/api';
import type { Task } from '../lib/types';
import { CheckButton } from './TaskItem';
import { Button, IconButton, Input, Spinner, errorText, useUi } from './ui';

interface Step { id: number; text: string; done: boolean }

/** Checklist inside a task: add by hand or let the AI split the task into steps. */
export function TaskSteps({ task }: { task: Task }) {
  const { t } = useI18n();
  const { toast, confirm } = useUi();
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null);

  useEffect(() => {
    let alive = true;
    api<{ steps: Step[] }>(`/api/tasks/${task.id}/steps`).then((r) => alive && setSteps(r.steps)).catch(() => alive && setSteps([]));
    return () => { alive = false; };
  }, [task.id]);

  const run = async (fn: () => Promise<{ steps: Step[] }>) => {
    try {
      const r = await fn();
      setSteps(r.steps);
      invalidate('tasks');
      return true;
    } catch (e) { toast(errorText(e, t), 'error'); return false; }
  };

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    if (await run(() => api(`/api/tasks/${task.id}/steps`, { method: 'POST', body: { text } }))) setText('');
    setBusy(false);
  };

  const generate = async () => {
    if (steps && steps.length > 0) {
      const ok = await confirm({ title: t('steps.replaceTitle'), text: t('steps.replaceText'), confirmLabel: t('steps.replace') });
      if (ok === false) return;
    }
    setAiBusy(true);
    if (await run(() => api(`/api/tasks/${task.id}/steps/generate`, { method: 'POST' }))) toast(t('steps.generated'));
    setAiBusy(false);
  };

  const saveEdit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!editing) return;
    if (editing.text.trim()) await run(() => api(`/api/steps/${editing.id}`, { method: 'PATCH', body: { text: editing.text } }));
    setEditing(null);
  };

  const done = steps?.filter((s) => s.done).length || 0;
  const total = steps?.length || 0;

  return (
    <section className="steps" aria-label={t('steps.title')}>
      <div className="steps-head">
        <h3 className="h-sm"><LuListChecks aria-hidden /> {t('steps.title')} {total > 0 && <span className="muted">{done}/{total}</span>}</h3>
        <Button size="sm" variant={total ? 'ghost' : 'primary'} icon={<LuSparkles />} loading={aiBusy} onClick={generate} disabled={aiBusy}>
          {aiBusy ? t('steps.thinking') : total ? t('steps.regenerate') : t('steps.generate')}
        </Button>
      </div>
      {total > 0 && <div className="steps-bar" aria-hidden><div style={{ width: `${(done / total) * 100}%` }} /></div>}

      {steps === null && <Spinner />}
      {steps?.length === 0 && !aiBusy && <p className="muted small">{t('steps.empty')}</p>}
      <ul className="steps-list">
        {steps?.map((s) => (
          <li key={s.id} className={s.done ? 'done' : undefined}>
            <CheckButton done={s.done} label={t(s.done ? 'steps.undo' : 'steps.markDone')}
              onClick={async () => { await run(() => api(`/api/steps/${s.id}`, { method: 'PATCH', body: { done: !s.done } })); }} />
            {editing?.id === s.id ? (
              <form className="step-edit" onSubmit={saveEdit}>
                <Input autoFocus value={editing.text} maxLength={200} aria-label={t('common.edit')}
                  onChange={(e) => setEditing({ id: s.id, text: e.target.value })} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setEditing(null); } }} />
                <IconButton label={t('common.save')} type="submit"><LuCheck /></IconButton>
                <IconButton label={t('common.cancel')} type="button" onClick={() => setEditing(null)}><LuX /></IconButton>
              </form>
            ) : (
              <>
                <span className="step-text">{s.text}</span>
                <span className="step-actions">
                  <IconButton label={t('common.edit')} onClick={() => setEditing({ id: s.id, text: s.text })}><LuPencil /></IconButton>
                  <IconButton label={t('common.delete')} className="danger-hover" onClick={() => run(() => api(`/api/steps/${s.id}`, { method: 'DELETE' }))}><LuTrash2 /></IconButton>
                </span>
              </>
            )}
          </li>
        ))}
      </ul>

      <form className="step-add" onSubmit={add}>
        <Input value={text} maxLength={200} placeholder={t('steps.addPh')} aria-label={t('steps.addPh')} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" icon={<LuPlus />} loading={busy} disabled={!text.trim() || busy}>{t('steps.add')}</Button>
      </form>
    </section>
  );
}

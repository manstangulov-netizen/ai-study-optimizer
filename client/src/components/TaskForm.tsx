import { createContext, useCallback, useContext, useState, type FormEvent, type ReactNode } from 'react';
import { useI18n } from '../i18n';
import { api, invalidateTaskData } from '../lib/api';
import { addDays, todayStr } from '../lib/format';
import { DIFFICULTIES, PRIORITIES, SUBJECTS, TASK_TYPES, type Task } from '../lib/types';
import { Button, Field, Input, Modal, Segmented, Select, Textarea, errorText, fieldErrors, useUi } from './ui';

interface FormState {
  title: string; subject: string; description: string; date: string; time: string; hours: string; minutes: string;
  difficulty: string; priority: string; taskType: string;
}
const empty = (): FormState => ({
  title: '', subject: '', description: '', date: addDays(todayStr(), 1), time: '09:00', hours: '0', minutes: '45',
  difficulty: 'medium', priority: 'medium', taskType: 'homework',
});
const fromTask = (t: Task): FormState => ({
  title: t.title, subject: t.subject, description: t.description, date: t.deadline.slice(0, 10), time: t.deadline.slice(11, 16),
  hours: String(Math.floor(t.durationMinutes / 60)), minutes: String(t.durationMinutes % 60),
  difficulty: t.difficulty, priority: t.priority, taskType: t.taskType,
});

const EditorCtx = createContext<{ open: (task?: Task) => void } | null>(null);
export const useTaskEditor = () => {
  const c = useContext(EditorCtx);
  if (!c) throw new Error('useTaskEditor outside provider');
  return c;
};

export function TaskEditorProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ open: boolean; task?: Task }>({ open: false });
  const open = useCallback((task?: Task) => setState({ open: true, task }), []);
  return (
    <EditorCtx.Provider value={{ open }}>
      {children}
      {state.open && <TaskFormModal task={state.task} onClose={() => setState({ open: false })} />}
    </EditorCtx.Provider>
  );
}

function TaskFormModal({ task, onClose }: { task?: Task; onClose: () => void }) {
  const { t } = useI18n();
  const { toast } = useUi();
  const [f, setF] = useState<FormState>(() => (task ? fromTask(task) : empty()));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: keyof FormState) => (e: { target: { value: string } }) => { setF((s) => ({ ...s, [k]: e.target.value })); setErrors((x) => ({ ...x, [k]: '' })); };

  const validate = () => {
    const e: Record<string, string> = {};
    if (!f.title.trim()) e.title = t('errors.TITLE_REQUIRED');
    else if (f.title.trim().length > 120) e.title = t('errors.TITLE_TOO_LONG');
    if (!f.subject) e.subject = t('errors.SUBJECT_REQUIRED');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date) || !/^\d{2}:\d{2}$/.test(f.time)) e.deadline = t('errors.DEADLINE_INVALID');
    const h = Number(f.hours || 0), m = Number(f.minutes || 0);
    if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || m < 0) e.duration = t('errors.DURATION_INVALID');
    else if (h * 60 + m < 5) e.duration = t('errors.DURATION_MIN');
    else if (h * 60 + m > 1440) e.duration = t('errors.DURATION_MAX');
    if (f.description.length > 2000) e.description = t('errors.DESCRIPTION_TOO_LONG');
    return e;
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (busy) return;
    const e = validate();
    setErrors(e);
    if (Object.values(e).some(Boolean)) return;
    setBusy(true);
    const body = {
      title: f.title.trim(), subject: f.subject, description: f.description.trim(), deadline: `${f.date}T${f.time}`,
      durationMinutes: Number(f.hours || 0) * 60 + Number(f.minutes || 0), difficulty: f.difficulty, priority: f.priority, taskType: f.taskType,
    };
    try {
      if (task) await api(`/api/tasks/${task.id}`, { method: 'PUT', body });
      else await api('/api/tasks', { method: 'POST', body });
      toast(t(task ? 'tasks.updated' : 'tasks.created'));
      invalidateTaskData();
      onClose();
    } catch (err) {
      const fe = fieldErrors(err, t);
      if (fe.durationMinutes) fe.duration = fe.durationMinutes;
      setErrors(fe);
      if (!Object.keys(fe).length) toast(errorText(err, t), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={t(task ? 'tasks.editTitle' : 'tasks.newTitle')} size="lg"
      footer={<>
        <Button variant="ghost" onClick={onClose} type="button">{t('common.cancel')}</Button>
        <Button variant="primary" type="submit" form="task-form" loading={busy}>{t(task ? 'common.save' : 'common.create')}</Button>
      </>}>
      <form id="task-form" className="form-grid" onSubmit={submit} noValidate>
        <Field label={t('tasks.fieldTitle')} error={errors.title} htmlFor="tf-title" className="span-2">
          <Input id="tf-title" value={f.title} onChange={set('title')} placeholder={t('tasks.fieldTitlePh')} maxLength={120} autoFocus aria-invalid={!!errors.title} />
        </Field>
        <Field label={t('tasks.fieldSubject')} error={errors.subject} htmlFor="tf-subject">
          <Select id="tf-subject" value={f.subject} onChange={set('subject')} aria-invalid={!!errors.subject}>
            <option value="" disabled>{t('tasks.fieldSubjectPh')}</option>
            {SUBJECTS.map((s) => <option key={s} value={s}>{t(`subjects.${s}`)}</option>)}
            <option value="other">{t('subjects.other')}</option>
          </Select>
        </Field>
        <Field label={t('tasks.fieldType')} htmlFor="tf-type">
          <Select id="tf-type" value={f.taskType} onChange={set('taskType')}>
            {TASK_TYPES.map((s) => <option key={s} value={s}>{t(`taskType.${s}`)}</option>)}
          </Select>
        </Field>
        <Field label={t('tasks.fieldDeadline')} error={errors.deadline}>
          <div className="row-2">
            <Input type="date" value={f.date} onChange={set('date')} aria-label={t('tasks.fieldDate')} />
            <Input type="time" value={f.time} onChange={set('time')} aria-label={t('tasks.fieldTime')} />
          </div>
        </Field>
        <Field label={t('tasks.fieldDuration')} error={errors.duration}>
          <div className="row-2 duration">
            <label className="suffix-input"><Input type="number" min={0} max={24} value={f.hours} onChange={set('hours')} aria-label={t('tasks.fieldHours')} /><span>{t('common.hours')}</span></label>
            <label className="suffix-input"><Input type="number" min={0} max={59} step={5} value={f.minutes} onChange={set('minutes')} aria-label={t('tasks.fieldMinutes')} /><span>{t('common.minutes')}</span></label>
          </div>
        </Field>
        <Field label={t('tasks.fieldDifficulty')}>
          <Segmented ariaLabel={t('tasks.fieldDifficulty')} value={f.difficulty} onChange={(v) => setF((s) => ({ ...s, difficulty: v }))}
            options={DIFFICULTIES.map((d) => ({ value: d, label: t(`difficulty.${d}`) }))} />
        </Field>
        <Field label={t('tasks.fieldPriority')}>
          <Segmented ariaLabel={t('tasks.fieldPriority')} value={f.priority} onChange={(v) => setF((s) => ({ ...s, priority: v }))}
            options={PRIORITIES.map((d) => ({ value: d, label: t(`priority.${d}`) }))} />
        </Field>
        <Field label={<>{t('tasks.fieldDescription')} <span className="muted small">({t('common.optional')})</span></>} error={errors.description} htmlFor="tf-desc" className="span-2">
          <Textarea id="tf-desc" rows={3} value={f.description} onChange={set('description')} placeholder={t('tasks.fieldDescriptionPh')} maxLength={2000} />
        </Field>
      </form>
    </Modal>
  );
}

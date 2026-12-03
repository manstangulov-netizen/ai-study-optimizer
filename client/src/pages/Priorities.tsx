import { useState } from 'react';
import { LuTarget, LuInfo, LuArrowUp, LuCalendar, LuClock, LuTriangleAlert, LuFootprints } from 'react-icons/lu';
import { useI18n } from '../i18n';
import { api, invalidate, useQuery } from '../lib/api';
import { fmtDeadline, fmtDuration } from '../lib/format';
import type { Priority, PriorityResult, Task } from '../lib/types';
import { Badge, Button, EmptyState, ErrorBox, PageHeader, Select, Skeleton, SubjectTag, cx, errorText, useUi } from '../components/ui';
import { useRouter } from '../lib/app';

interface Item { task: Task; result: PriorityResult }

export function PrioritiesPage() {
  const { t } = useI18n();
  const { navigate } = useRouter();
  const { data, error, loading, reload } = useQuery<{ items: Item[] }>('/api/priorities', ['priorities']);
  const [showHow, setShowHow] = useState(false);
  const items = data?.items || [];
  const groups: Priority[] = ['high', 'medium', 'low'];

  return (
    <div className="page">
      <PageHeader title={t('priorities.title')} subtitle={t('priorities.subtitle')}
        actions={<Button variant="ghost" icon={<LuInfo />} onClick={() => setShowHow((v) => !v)} aria-expanded={showHow}>{t('priorities.howTitle')}</Button>} />
      {showHow && <div className="banner banner-info"><LuInfo aria-hidden /><span>{t('priorities.howText')}<br /><span className="muted">{t('priorities.manualNote')}</span></span></div>}

      {error && !data && <ErrorBox error={error} onRetry={reload} />}
      {loading && !data && <div className="prio-cols">{[0, 1, 2].map((i) => <div key={i} className="card"><Skeleton h={24} w="50%" />{[0, 1].map((j) => <Skeleton key={j} h={150} className="mt12" />)}</div>)}</div>}
      {data && items.length === 0 && (
        <EmptyState icon={<LuTarget />} title={t('priorities.empty')} text={t('priorities.emptyText')}
          action={<Button variant="primary" onClick={() => navigate('/tasks?new=1')}>{t('dashboard.addTask')}</Button>} />
      )}
      {data && items.length > 0 && (
        <div className="prio-cols">
          {groups.map((g) => {
            const list = items.filter((i) => i.result.level === g);
            return (
              <section key={g} className={cx('prio-col', `prio-${g}`)} aria-label={t(`priorities.${g}`)}>
                <header>
                  <h2>{t(`priorities.${g}`)} <span className="tab-count">{list.length}</span></h2>
                  <p className="muted small">{t(`priorities.${g}Hint`)}</p>
                </header>
                {list.length === 0 && <p className="muted small pad-y center">—</p>}
                {list.map((i) => <PrioCard key={i.task.id} item={i} />)}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

function PrioCard({ item }: { item: Item }) {
  const { t, lang } = useI18n();
  const { toast } = useUi();
  const { task, result: r } = item;
  const [busy, setBusy] = useState(false);
  const factorText = (f: PriorityResult['factors'][0]) => t(`priorities.factors.${f.key}`, f.params);

  const setOverride = async (level: Priority | null) => {
    setBusy(true);
    try {
      await api(`/api/tasks/${task.id}/override`, { method: 'PATCH', body: { level } });
      toast(t(level ? 'priorities.overrideSaved' : 'priorities.overrideReset'));
      invalidate('priorities', 'tasks');
    } catch (e) { toast(errorText(e, t), 'error'); }
    finally { setBusy(false); }
  };

  return (
    <article className="prio-card">
      <div className="prio-top">
        <h3>{task.title}</h3>
        <span className="score" title={t('priorities.score')}><b>{r.score}</b><small>/100</small></span>
      </div>
      <div className="score-bar" aria-hidden><div style={{ width: `${r.score}%` }} /></div>
      <div className="task-meta">
        <SubjectTag subject={task.subject} compact />
        <span className="meta"><LuCalendar aria-hidden /> {fmtDeadline(task.deadline, lang, t)}</span>
        <span className="meta"><LuClock aria-hidden /> {fmtDuration(task.durationMinutes, t)}</span>
        <span className="meta">{t(`difficulty.${task.difficulty}`)}</span>
        <span className="meta">{t(`taskType.${task.taskType}`)}</span>
      </div>
      <div className="row gap-sm wrap">
        {r.manual ? <Badge tone="purple">{t('priorities.manual')}</Badge> : null}
        {r.manual && <span className="muted small">{t('priorities.auto', { level: t(`priority.${r.autoLevel}`) })}</span>}
        {r.atRisk && <Badge tone="danger"><LuTriangleAlert aria-hidden /> {t('priorities.atRisk')}</Badge>}
        {task.isDemo && <Badge tone="blue">{t('common.demo')}</Badge>}
      </div>
      <div className="why">
        <span className="why-label"><LuArrowUp aria-hidden /> {t('priorities.why')}</span>
        <ul>{r.reasons.map((f, i) => <li key={i}><span>{factorText(f)}</span><b>+{f.points}</b></li>)}</ul>
      </div>
      <div className="next">
        <LuFootprints aria-hidden />
        <span><b>{t('priorities.next')}:</b> {t(`priorities.actions.${r.nextAction}`)}</span>
      </div>
      <div className="prio-foot">
        <label className="small muted" htmlFor={`ov-${task.id}`}>{t('priorities.override')}</label>
        <Select id={`ov-${task.id}`} value={task.smartOverride || ''} disabled={busy}
          onChange={(e) => setOverride((e.target.value || null) as Priority | null)}>
          <option value="">{r.manual ? t('priorities.resetAuto') : t('priorities.auto', { level: t(`priority.${r.autoLevel}`) })}</option>
          <option value="high">{t('priority.high')}</option>
          <option value="medium">{t('priority.medium')}</option>
          <option value="low">{t('priority.low')}</option>
        </Select>
      </div>
    </article>
  );
}

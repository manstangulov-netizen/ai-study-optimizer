import { useState } from 'react';
import { LuCircleAlert, LuCircleCheck, LuPlugZap, LuKeyRound, LuExternalLink } from 'react-icons/lu';
import { useI18n } from '../i18n';
import { api, invalidate, useQuery } from '../lib/api';
import { Badge, Button, Card, cx } from './ui';

export const PROVIDER_NAMES: Record<string, string> = {
  anthropic: 'Anthropic Claude', gemini: 'Google Gemini', groq: 'Groq', openrouter: 'OpenRouter', openai: 'OpenAI', custom: 'OpenAI-compatible',
};
interface Status { configured: boolean; provider: string | null; model: string | null; vision: boolean; keyHint: string | null }
interface TestResult extends Status { ok: boolean; code?: string; detail?: string }

/** AI connection status, a real connection test and step-by-step help for getting a key. */
export function AiCard() {
  const { t } = useI18n();
  const status = useQuery<Status>('/api/ai/status', []);
  const [res, setRes] = useState<TestResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [help, setHelp] = useState(false);
  const st = res || status.data;

  const test = async () => {
    setBusy(true);
    try { setRes(await api<TestResult>('/api/ai/test', { method: 'POST', body: {} })); }
    catch { setRes({ ok: false, code: 'AI_NETWORK_ERROR', configured: false, provider: null, model: null, vision: false, keyHint: null }); }
    finally { setBusy(false); invalidate('dashboard'); }
  };

  return (
    <Card title={<><LuPlugZap aria-hidden /> {t('ai.title')}</>} subtitle={t('ai.subtitle')}>
      <div className="stack-sm">
        <div className={cx('ai-status', st?.configured ? (res ? (res.ok ? 'ok' : 'bad') : 'on') : 'off')}>
          {st?.configured
            ? <>
              <div className="row gap-sm wrap">
                <b>{PROVIDER_NAMES[st.provider || 'custom']}</b>
                {st.model && <Badge tone="purple">{st.model}</Badge>}
                {st.vision ? <Badge tone="success">{t('ai.vision')}</Badge> : <Badge>{t('ai.noVision')}</Badge>}
              </div>
              {st.keyHint && <span className="muted small mono">{st.keyHint}</span>}
            </>
            : <span>{t('assistant.notConfiguredTitle')}</span>}
        </div>

        {res && (res.ok
          ? <div className="test-ok" role="status"><LuCircleCheck aria-hidden /> {t('ai.testOk')}</div>
          : (
            <div className="test-bad" role="alert">
              <LuCircleAlert aria-hidden />
              <div>
                <b>{t(`errors.${res.code}`)}</b>
                <p className="small">{t(`ai.fix.${res.code}`) !== `ai.fix.${res.code}` ? t(`ai.fix.${res.code}`) : t('ai.fix.default')}</p>
                {res.detail && <p className="small muted mono">{t('ai.providerSays')}: {res.detail}</p>}
              </div>
            </div>
          ))}

        <div className="row gap-sm wrap">
          <Button icon={<LuPlugZap />} loading={busy} onClick={test} disabled={!status.data?.configured}>{t('ai.test')}</Button>
          <Button variant="ghost" icon={<LuKeyRound />} onClick={() => setHelp((h) => !h)} aria-expanded={help}>{t('ai.howTo')}</Button>
        </div>

        {help && (
          <ol className="ai-help">
            <li>{t('ai.step1')} <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noopener noreferrer">aistudio.google.com/app/apikey <LuExternalLink aria-hidden /></a> {t('ai.step1b')}</li>
            <li>{t('ai.step2')}</li>
            <li>{t('ai.step3')}<pre className="mono">notepad .env</pre></li>
            <li>{t('ai.step4')}<pre className="mono">AI_API_KEY=AQ.Ab…</pre></li>
            <li>{t('ai.step5')}</li>
            <li className="muted">{t('ai.other')}</li>
          </ol>
        )}
      </div>
    </Card>
  );
}

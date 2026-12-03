/**
 * Server-side AI provider integration. API keys are read from environment variables only
 * and are never sent to the browser or written to logs.
 *
 * Easiest setup: put ANY supported key into AI_API_KEY — the provider is detected from the key itself:
 *   sk-ant-…  → Anthropic (Claude)          AIza… / AQ.… → Google Gemini (free tier, native API)
 *   gsk_…     → Groq (has a free tier)      sk-or-… → OpenRouter
 *   sk-…      → OpenAI                      other  → any OpenAI-compatible API (set AI_BASE_URL)
 * Also supported (backwards compatible): ANTHROPIC_API_KEY, OPENAI_API_KEY (+ OPENAI_BASE_URL),
 * AI_MODEL / ANTHROPIC_MODEL / OPENAI_MODEL to pin a model, AI_VISION=false for text-only models.
 */

export type Part =
  | { type: 'text'; text: string }
  | { type: 'image'; mime: string; data: string } // base64
  | { type: 'pdf'; data: string; name: string; text?: string };
export interface ChatMsg { role: 'user' | 'assistant'; parts: Part[] }

export type ProviderKind = 'anthropic' | 'gemini' | 'groq' | 'openrouter' | 'openai' | 'custom';
export interface AiConfig {
  configured: boolean;
  provider: ProviderKind | null;
  protocol: 'anthropic' | 'openai' | 'gemini' | null;
  model: string | null;
  vision: boolean;
  nativePdf: boolean;
  /** first characters of the key + env var name — safe to show, helps to spot a wrong key */
  keyHint: string | null;
}
interface Resolved extends AiConfig { key: string; baseUrl: string }

const BASE: Record<ProviderKind, string> = {
  anthropic: 'https://api.anthropic.com',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  groq: 'https://api.groq.com/openai/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  openai: 'https://api.openai.com/v1',
  custom: 'https://api.openai.com/v1',
};
const FALLBACK_MODEL: Record<ProviderKind, string> = {
  anthropic: 'claude-sonnet-5-5',
  gemini: 'gemini-2.5-flash',
  groq: 'llama-3.3-70b-versatile',
  openrouter: 'openrouter/auto',
  openai: 'gpt-4o-mini',
  custom: 'gpt-4o-mini',
};

/** Removes typical copy-paste mistakes: spaces, quotes, "Bearer ", line breaks. */
export const cleanKey = (k: string | undefined) => (k || '').replace(/^\s*(bearer\s+)?/i, '').trim().replace(/^["'`]+|["'`]+$/g, '').replace(/\s+/g, '');

export function detectProvider(key: string): ProviderKind {
  if (key.startsWith('sk-ant-')) return 'anthropic';
  // Google: classic keys start with AIza, keys created since 2026 start with AQ.
  if (key.startsWith('AIza') || key.startsWith('AQ.')) return 'gemini';
  if (key.startsWith('gsk_')) return 'groq';
  if (key.startsWith('sk-or-')) return 'openrouter';
  if (key.startsWith('sk-')) return 'openai';
  return 'custom';
}

function resolve(): Resolved | null {
  const env = process.env;
  const candidates: [string, string][] = [
    ['AI_API_KEY', cleanKey(env.AI_API_KEY)],
    ['ANTHROPIC_API_KEY', cleanKey(env.ANTHROPIC_API_KEY)],
    ['OPENAI_API_KEY', cleanKey(env.OPENAI_API_KEY)],
  ];
  const forced = (env.AI_PROVIDER || '').toLowerCase();
  let pick = candidates.find(([, k]) => k);
  if (forced === 'anthropic') pick = candidates.find(([n, k]) => k && (n === 'ANTHROPIC_API_KEY' || detectProvider(k) === 'anthropic')) || pick;
  if (forced === 'openai') pick = candidates.find(([n, k]) => k && n === 'OPENAI_API_KEY') || pick;
  if (!pick) return null;
  const [varName, key] = pick;
  // the key itself decides the provider — a Gemini key pasted into ANTHROPIC_API_KEY still works
  let provider = detectProvider(key);
  const customBase = (env.AI_BASE_URL || (varName === 'OPENAI_API_KEY' ? env.OPENAI_BASE_URL : '') || '').trim();
  if (provider === 'custom' && varName === 'ANTHROPIC_API_KEY' && !customBase) provider = 'anthropic';
  const protocol = provider === 'anthropic' ? 'anthropic' : provider === 'gemini' ? 'gemini' : 'openai';
  const baseUrl = (provider === 'anthropic' ? env.ANTHROPIC_BASE_URL || BASE.anthropic : customBase || BASE[provider]).replace(/\/+$/, '');
  const pinned = (env.AI_MODEL || (provider === 'anthropic' ? env.ANTHROPIC_MODEL : env.OPENAI_MODEL) || '').trim();
  const model = workingModel.get(provider + baseUrl) || pinned || autoModel.get(provider + baseUrl) || FALLBACK_MODEL[provider];
  let vision = provider !== 'groq' || /scout|maverick|vision/i.test(model);
  if ((env.AI_VISION || '').toLowerCase() === 'false') vision = false;
  return {
    configured: true, provider, protocol, model, vision, nativePdf: provider === 'anthropic' || provider === 'gemini',
    keyHint: `${varName}: ${key.slice(0, Math.min(7, Math.max(3, key.length - 4)))}…`, key, baseUrl,
  };
}

export function aiConfig(): AiConfig {
  const r = resolve();
  if (!r) return { configured: false, provider: null, protocol: null, model: null, vision: false, nativePdf: false, keyHint: null };
  const { key: _k, baseUrl: _b, ...pub } = r;
  return pub;
}

// ---- automatic model choice (when no model is pinned): ask the provider which models exist ----
const autoModel = new Map<string, string>();
/** Models that answered successfully (per provider) — preferred on the next requests. */
const workingModel = new Map<string, string>();
/** Every chat-capable model id the key can use (filled from the provider's model list). */
const modelList = new Map<string, string[]>();

/** Gemini models in order of preference: newest stable Flash → "flash-latest" → newest Flash-Lite. Skips tts/image/preview/omni. */
export function rankGemini(ids: string[]): string[] {
  const ver = (i: string) => parseFloat(i.slice(7)) || 0;
  const flash = ids.filter((i) => /^gemini-\d+(\.\d+)?-flash$/.test(i)).sort((a, b) => ver(b) - ver(a));
  const lite = ids.filter((i) => /^gemini-\d+(\.\d+)?-flash-lite$/.test(i)).sort((a, b) => ver(b) - ver(a));
  const aliases = ['gemini-flash-latest', 'gemini-flash-lite-latest'].filter((a) => ids.includes(a));
  return [...new Set([...flash, aliases[0], ...lite, aliases[1]].filter(Boolean) as string[])];
}
const PREFER: Partial<Record<ProviderKind, (ids: string[]) => string | undefined>> = {
  anthropic: (ids) => ids.find((i) => /^claude-sonnet/.test(i)) || ids.find((i) => /^claude-/.test(i)),
  gemini: (ids) => rankGemini(ids)[0],
  groq: (ids) => ids.find((i) => /llama-4-scout/.test(i)) || ids.find((i) => i === 'llama-3.3-70b-versatile') || ids.find((i) => /llama/.test(i)),
  openai: (ids) => ids.find((i) => /^gpt-4o-mini$/.test(i)) || ids.filter((i) => /^gpt-[\d.]+-mini$/.test(i)).sort().reverse()[0],
};
export async function ensureModel(): Promise<void> {
  const r = resolve();
  if (!r) return;
  const env = process.env;
  const pinned = !!(env.AI_MODEL || (r.provider === 'anthropic' ? env.ANTHROPIC_MODEL : env.OPENAI_MODEL));
  const cacheKey = r.provider + r.baseUrl;
  if (modelList.has(cacheKey) || !PREFER[r.provider!]) return;
  try {
    const res = await fetch(r.protocol === 'anthropic' ? `${r.baseUrl}/v1/models?limit=100` : r.protocol === 'gemini' ? `${r.baseUrl}/models?pageSize=200` : `${r.baseUrl}/models`, {
      headers: r.protocol === 'anthropic'
        ? { 'x-api-key': r.key, 'anthropic-version': '2023-06-01' }
        : r.protocol === 'gemini' ? { 'x-goog-api-key': r.key } : { authorization: `Bearer ${r.key}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return;
    const data: any = await res.json();
    const list: any[] = (data.data || data.models || []).filter((m: any) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'));
    const ids: string[] = list.map((m: any) => String(m.id || m.name || '').replace(/^models\//, '')).filter(Boolean);
    modelList.set(cacheKey, ids);
    const chosen = PREFER[r.provider!]!(ids);
    if (chosen && !pinned) autoModel.set(cacheKey, chosen);
  } catch { /* keep fallback */ }
}

export class AiError extends Error {
  constructor(public code: string, public status = 502, message?: string) { super(message || code); }
}

const TIMEOUT_MS = 240_000;
/** If a model sends no text for this long, try the next model (free tiers can hang under load). */
const FIRST_TOKEN_MS = Number(process.env.AI_FIRST_TOKEN_TIMEOUT_MS || 40_000);

/** Streams assistant text. Calls onDelta for every chunk; resolves with the full text. */
export async function streamChat(system: string, messages: ChatMsg[], onDelta: (t: string) => void, signal: AbortSignal): Promise<string> {
  await ensureModel();
  const cfg = resolve();
  if (!cfg) throw new AiError('AI_NOT_CONFIGURED', 503);
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const combined = AbortSignal.any([signal, timeout]);
  if (cfg.protocol === 'anthropic') return streamAnthropic(cfg, system, messages, onDelta, combined);
  if (cfg.protocol === 'gemini') return streamGemini(cfg, system, messages, onDelta, combined);
  return streamOpenAI(cfg, system, messages, onDelta, combined);
}

async function readSse(res: Response, onEvent: (data: string) => void) {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).replace(/\r$/, '');
      buf = buf.slice(idx + 1);
      if (line.startsWith('data:')) onEvent(line.slice(5).trim());
    }
  }
}

async function failFromResponse(res: Response): Promise<never> {
  let detail = '';
  try { detail = (await res.text()).slice(0, 600); } catch { /* ignore */ }
  const d = detail.toLowerCase();
  if (/location is not supported|not available in your (country|region)|unsupported_country|user location/.test(d) && res.status !== 429) throw new AiError('AI_REGION', 502, detail);
  if (/credit balance|insufficient_quota|billing|payment required|exceeded your current quota/.test(d) || res.status === 402) throw new AiError('AI_NO_CREDITS', 502, detail);
  if (res.status === 401 || res.status === 403 || /api key not valid|api_key_invalid|invalid[_ ]api[_ ]key|invalid x-api-key|incorrect api key/.test(d)) throw new AiError('AI_AUTH_FAILED', 502, detail);
  if (res.status === 429 || /rate limit|quota/.test(d)) throw new AiError('AI_RATE_LIMITED', 429, detail);
  if (res.status === 404 || /model.*(not found|does not exist|not supported)|no such model/.test(d)) throw new AiError('AI_MODEL_NOT_FOUND', 502, detail);
  if (res.status === 400 || res.status === 413) throw new AiError('AI_BAD_REQUEST', 502, detail);
  if (res.status === 529 || res.status === 503 || res.status === 500) throw new AiError('AI_OVERLOADED', 502, detail);
  throw new AiError('AI_PROVIDER_ERROR', 502, `HTTP ${res.status} ${detail}`);
}

/** Small real request to check the key + model; returns a safe summary for the Settings page. */
export async function testConnection() {
  const cfg0 = aiConfig();
  if (!cfg0.configured) return { ok: false, code: 'AI_NOT_CONFIGURED', ...cfg0 };
  const ac = new AbortController();
  let got = '';
  try {
    await streamChat('Reply with one word.', [{ role: 'user', parts: [{ type: 'text', text: 'Say OK' }] }], (t) => {
      got += t;
      if (got.length > 0) ac.abort();
    }, ac.signal);
    return { ok: true, ...aiConfig() };
  } catch (e: any) {
    if (got) return { ok: true, ...aiConfig() };
    const code = e instanceof AiError ? e.code : 'AI_PROVIDER_ERROR';
    // provider message (never contains our key) helps to understand what's wrong
    let detail = String(e?.message || '');
    try { const j = JSON.parse(detail); detail = j?.error?.message || j?.[0]?.error?.message || j?.message || detail; } catch { /* plain text */ }
    return { ok: false, code, detail: detail.replace(/(sk-[\w-]{6})[\w-]+|(AIza[\w-]{4})[\w-]+|(gsk_[\w]{4})\w+/g, '$1$2$3…').slice(0, 300), ...aiConfig() };
  }
}

async function streamAnthropic(cfg: Resolved, system: string, messages: ChatMsg[], onDelta: (t: string) => void, signal: AbortSignal) {
  const base = cfg.baseUrl;
  const model = cfg.model!;
  const body = {
    model,
    max_tokens: Number(process.env.AI_MAX_TOKENS || 4096),
    system,
    stream: true,
    messages: messages.map((m) => ({
      role: m.role,
      content: m.parts.map((p) => {
        if (p.type === 'text') return { type: 'text', text: p.text };
        if (p.type === 'image') return { type: 'image', source: { type: 'base64', media_type: p.mime, data: p.data } };
        return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: p.data }, title: p.name };
      }),
    })),
  };
  let res: Response;
  try {
    res = await fetch(`${base}/v1/messages`, {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', 'x-api-key': cfg.key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify(body),
    });
  } catch (e: any) {
    if (signal.aborted) throw new AiError('AI_ABORTED', 499);
    throw new AiError('AI_NETWORK_ERROR', 502, e?.message);
  }
  if (!res.ok) await failFromResponse(res);
  let full = '';
  let streamError: string | null = null;
  await readSse(res, (data) => {
    try {
      const ev = JSON.parse(data);
      if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') { full += ev.delta.text; onDelta(ev.delta.text); }
      if (ev.type === 'error') streamError = ev.error?.type || 'error';
    } catch { /* ignore keep-alives */ }
  });
  if (streamError) throw new AiError(streamError === 'overloaded_error' ? 'AI_OVERLOADED' : 'AI_PROVIDER_ERROR', 502, streamError);
  return full;
}

async function streamOpenAI(cfg: Resolved, system: string, messages: ChatMsg[], onDelta: (t: string) => void, signal: AbortSignal) {
  const base = cfg.baseUrl;
  const model = cfg.model!;
  const vision = cfg.vision;
  const body = {
    model, stream: true,
    max_tokens: Number(process.env.AI_MAX_TOKENS || 4096),
    messages: [
      { role: 'system', content: system },
      ...messages.map((m) => {
        const hasImage = m.parts.some((p) => p.type === 'image');
        if (!hasImage || !vision) {
          return { role: m.role, content: m.parts.map((p) => (p.type === 'text' ? p.text : p.type === 'pdf' ? p.text || '' : '')).join('\n\n') };
        }
        return {
          role: m.role,
          content: m.parts.map((p) => p.type === 'image'
            ? { type: 'image_url', image_url: { url: `data:${p.mime};base64,${p.data}` } }
            : { type: 'text', text: p.type === 'text' ? p.text : p.text || '' }),
        };
      }),
    ],
  };
  let res: Response;
  try {
    res = await fetch(`${base}/chat/completions`, {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.key}` },
      body: JSON.stringify(body),
    });
  } catch (e: any) {
    if (signal.aborted) throw new AiError('AI_ABORTED', 499);
    throw new AiError('AI_NETWORK_ERROR', 502, e?.message);
  }
  if (!res.ok) await failFromResponse(res);
  let full = '';
  await readSse(res, (data) => {
    if (data === '[DONE]') return;
    try {
      const ev = JSON.parse(data);
      const t = ev.choices?.[0]?.delta?.content;
      if (typeof t === 'string' && t) { full += t; onDelta(t); }
    } catch { /* ignore */ }
  });
  return full;
}

/** Native Google Gemini API — works with both key formats (AIza… and the newer AQ.…).
 *  If a model is overloaded (503), retired (404), rate-limited (429) or silent for too long,
 *  the next model from the key's own model list is tried automatically and remembered. */
async function streamGemini(cfg: Resolved, system: string, messages: ChatMsg[], onDelta: (t: string) => void, signal: AbortSignal) {
  const cacheKey = cfg.provider + cfg.baseUrl;
  const ranked = rankGemini(modelList.get(cacheKey) || []);
  const candidates = [...new Set([cfg.model!.replace(/^models\//, ''), ...ranked])].slice(0, 5);
  let lastErr: unknown = null;
  for (const model of candidates) {
    let sent = false;
    try {
      const text = await geminiAttempt(cfg, model, system, messages, (t) => { sent = true; onDelta(t); }, signal);
      workingModel.set(cacheKey, model);
      return text;
    } catch (e: any) {
      if (signal.aborted) throw new AiError('AI_ABORTED', 499);
      if (sent) throw e; // part of the answer was already shown — don't mix two models
      const code = e instanceof AiError ? e.code : 'AI_PROVIDER_ERROR';
      const retryable = ['AI_OVERLOADED', 'AI_MODEL_NOT_FOUND', 'AI_RATE_LIMITED', 'AI_TIMEOUT', 'AI_PROVIDER_ERROR', 'AI_EMPTY_RESPONSE'].includes(code);
      console.error(`[ai] ${model}: ${code}${retryable ? ' — trying another model' : ''}`);
      lastErr = e;
      if (workingModel.get(cacheKey) === model) workingModel.delete(cacheKey);
      if (!retryable) throw e;
    }
  }
  throw lastErr || new AiError('AI_PROVIDER_ERROR');
}

async function geminiAttempt(cfg: Resolved, model: string, system: string, messages: ChatMsg[], onDelta: (t: string) => void, outer: AbortSignal) {
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: m.parts.map((p) => {
        if (p.type === 'text') return { text: p.text || ' ' };
        if (p.type === 'image') return { inlineData: { mimeType: p.mime, data: p.data } };
        return { inlineData: { mimeType: 'application/pdf', data: p.data } };
      }),
    })),
    generationConfig: { maxOutputTokens: Number(process.env.AI_MAX_TOKENS || 8192) },
  };
  // abort this attempt if the model stays silent too long (but never once text is flowing)
  const local = new AbortController();
  let timedOut = false;
  let timer: NodeJS.Timeout | null = setTimeout(() => { timedOut = true; local.abort(); }, FIRST_TOKEN_MS);
  const stopTimer = () => { if (timer) { clearTimeout(timer); timer = null; } };
  const signal = AbortSignal.any([outer, local.signal]);
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': cfg.key },
      body: JSON.stringify(body),
    });
  } catch (e: any) {
    stopTimer();
    if (timedOut) throw new AiError('AI_TIMEOUT', 504);
    if (outer.aborted) throw new AiError('AI_ABORTED', 499);
    throw new AiError('AI_NETWORK_ERROR', 502, e?.message);
  }
  if (!res.ok) { stopTimer(); await failFromResponse(res); }
  let full = '';
  let blocked = false;
  try {
    await readSse(res, (data) => {
      let ev: any;
      try { ev = JSON.parse(data); } catch { return; }
      if (ev.error) throw new AiError(ev.error.code === 503 ? 'AI_OVERLOADED' : 'AI_PROVIDER_ERROR', 502, JSON.stringify(ev.error));
      for (const c of ev.candidates || []) {
        for (const part of c.content?.parts || []) {
          if (typeof part.text === 'string' && part.text && !part.thought) { stopTimer(); full += part.text; onDelta(part.text); }
        }
        if (c.finishReason === 'SAFETY' || c.finishReason === 'PROHIBITED_CONTENT') blocked = true;
      }
      if (ev.promptFeedback?.blockReason) blocked = true;
    });
  } catch (e) {
    stopTimer();
    if (e instanceof AiError) throw e;
    if (timedOut) throw new AiError('AI_TIMEOUT', 504);
    if (outer.aborted) throw new AiError('AI_ABORTED', 499);
    throw new AiError('AI_NETWORK_ERROR', 502, String((e as any)?.message || e));
  }
  stopTimer();
  if (!full && blocked) throw new AiError('AI_BLOCKED', 502);
  if (!full) throw new AiError('AI_EMPTY_RESPONSE', 502);
  return full;
}

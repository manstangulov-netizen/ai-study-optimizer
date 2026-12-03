import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  LuArrowUp, LuCopy, LuEllipsisVertical, LuFileText, LuImage, LuListChecks, LuMessageSquare, LuPaperclip, LuPencil, LuPlus,
  LuRefreshCw, LuSearch, LuSparkles, LuSquare, LuTrash2, LuX, LuPanelLeft, LuCheck, LuKeyRound,
  LuBookOpen, LuListOrdered, LuClipboardCheck, LuCircleHelp, LuScrollText, LuBaby, LuRepeat,
} from 'react-icons/lu';
import { SUBJECTS } from '../lib/types';
import { useI18n } from '../i18n';
import { api, ApiError, invalidate, uploadFile, useQuery } from '../lib/api';
import { useAuth, useRouter } from '../lib/app';
import { fmtBytes } from '../lib/format';
import type { Attachment, Conversation, Message } from '../lib/types';
import { Markdown } from '../components/Markdown';
import { Avatar } from '../components/Layout';
import { Button, IconButton, Input, Spinner, cx, errorText, useUi } from '../components/ui';

type Mode = 'chat' | 'explain' | 'solve' | 'check' | 'quiz' | 'summary';
const MODES: { m: Mode; icon: typeof LuSparkles }[] = [
  { m: 'explain', icon: LuBookOpen }, { m: 'solve', icon: LuListOrdered }, { m: 'check', icon: LuClipboardCheck },
  { m: 'quiz', icon: LuCircleHelp }, { m: 'summary', icon: LuScrollText },
];
const EXT = ['.jpg', '.jpeg', '.png', '.webp', '.pdf', '.docx', '.txt'];
const MAX = 10 * 1024 * 1024;
interface Pending { key: string; name: string; size: number; pct: number; file?: Attachment; error?: string }

export function AssistantPage() {
  const { t, tl } = useI18n();
  const { search, navigate } = useRouter();
  const { user } = useAuth();
  const { toast, confirm } = useUi();
  const status = useQuery<{ configured: boolean; model: string | null; vision: boolean }>('/api/ai/status', []);
  const [q, setQ] = useState('');
  const [qDebounced, setQDebounced] = useState('');
  useEffect(() => { const id = setTimeout(() => setQDebounced(q), 250); return () => clearTimeout(id); }, [q]);
  const convs = useQuery<{ conversations: Conversation[] }>(`/api/conversations${qDebounced ? `?q=${encodeURIComponent(qDebounced)}` : ''}`, ['conversations']);
  const activeId = Number(search.get('c')) || null;
  const [messages, setMessages] = useState<Message[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [input, setInput] = useState('');
  const [pending, setPending] = useState<Pending[]>([]);
  const [useTasks, setUseTasks] = useState(false);
  const [mode, setMode] = useState<Mode>('chat');
  const [subject, setSubject] = useState<string>(() => { try { return localStorage.getItem('aso.chatSubject') || ''; } catch { return ''; } });
  useEffect(() => { try { localStorage.setItem('aso.chatSubject', subject); } catch { /* ignore */ } }, [subject]);
  const [streaming, setStreaming] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const prefilled = useRef(false);
  const skipLoad = useRef<number | null>(null);

  // prefill from ?prompt=… (e.g. "Ask AI for advice" on the dashboard)
  useEffect(() => {
    const p = search.get('prompt');
    if (p && !prefilled.current) {
      prefilled.current = true;
      setInput(p);
      if (search.get('useTasks') === '1') setUseTasks(true);
      navigate('/assistant', true);
      setTimeout(() => taRef.current?.focus(), 50);
    }
  }, [search, navigate]);

  // load messages of the active conversation
  useEffect(() => {
    setChatError(null);
    if (!activeId) { setMessages([]); return; }
    if (skipLoad.current === activeId) { skipLoad.current = null; return; } // conversation just created locally
    let cancelled = false;
    setLoadingMsgs(true);
    api<{ messages: Message[] }>(`/api/conversations/${activeId}/messages`)
      .then((r) => { if (!cancelled) setMessages(r.messages); })
      .catch((e) => { if (!cancelled) { if (e instanceof ApiError && e.status === 404) navigate('/assistant', true); else toast(errorText(e, t), 'error'); } })
      .finally(() => { if (!cancelled) setLoadingMsgs(false); });
    return () => { cancelled = true; };
  }, [activeId, navigate, t, toast]);

  // keep the view scrolled to the bottom while streaming
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    if (nearBottom || streaming === '') el.scrollTop = el.scrollHeight;
  }, [messages, streaming]);

  const autoGrow = () => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 220) + 'px';
  };
  useEffect(autoGrow, [input]);

  const newChat = () => { abortRef.current?.abort(); navigate('/assistant'); setMessages([]); setInput(''); setPending([]); setListOpen(false); setTimeout(() => taRef.current?.focus(), 50); };

  const addFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (pending.length + list.length > 5) { toast(t('assistant.maxFiles'), 'error'); return; }
    for (const f of list) {
      const ext = f.name.slice(f.name.lastIndexOf('.')).toLowerCase();
      const key = Math.random().toString(36).slice(2);
      if (!EXT.includes(ext)) { toast(`${f.name}: ${t('assistant.fileType')}`, 'error'); continue; }
      if (f.size > MAX) { toast(`${f.name}: ${t('assistant.fileTooLarge')}`, 'error'); continue; }
      setPending((p) => [...p, { key, name: f.name, size: f.size, pct: 0 }]);
      uploadFile(f, (pct) => setPending((p) => p.map((x) => (x.key === key ? { ...x, pct } : x))))
        .then((file) => setPending((p) => p.map((x) => (x.key === key ? { ...x, pct: 100, file } : x))))
        .catch((e) => {
          setPending((p) => p.filter((x) => x.key !== key));
          toast(`${f.name}: ${errorText(e, t)}`, 'error');
        });
    }
  };

  const uploading = pending.some((p) => !p.file);

  const run = useCallback(async (convId: number, body: { content?: string; fileIds?: number[]; retry?: boolean; mode?: string }) => {
    setChatError(null);
    setStreaming('');
    const ac = new AbortController();
    abortRef.current = ac;
    let acc = '';
    try {
      const res = await fetch(`/api/conversations/${convId}/messages`, {
        method: 'POST', signal: ac.signal, credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'aso' },
        body: JSON.stringify({ useTasks, subject: subject || null, mode: 'chat', ...body }),
      });
      if (!res.ok || !res.body) {
        let code = 'generic';
        try { code = (await res.json()).error || code; } catch { /* ignore */ }
        throw new ApiError(res.status, code);
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = /^event: (\w+)/m.exec(chunk)?.[1];
          const dataLine = /^data: (.*)$/m.exec(chunk)?.[1];
          if (!ev || !dataLine) continue;
          const data = JSON.parse(dataLine);
          if (ev === 'user') setMessages((m) => [...m.filter((x) => x.id > 0), data]);
          else if (ev === 'delta') { acc += data.t; setStreaming(acc); }
          else if (ev === 'done') { setMessages((m) => [...m, data]); acc = ''; }
          else if (ev === 'error') throw new ApiError(502, data.code);
        }
      }
    } catch (e: any) {
      if (e?.name === 'AbortError') {
        if (acc) setMessages((m) => [...m, { id: -Date.now(), role: 'assistant', content: acc + ' …', attachments: [], createdAt: '' }]);
      } else {
        setChatError(errorText(e, t));
        setMessages((m) => m.filter((x) => x.id > 0));
      }
    } finally {
      setStreaming(null);
      abortRef.current = null;
      invalidate('conversations');
    }
  }, [t, useTasks, subject]);

  const send = async (text?: string, modeOverride?: string) => {
    const content = (text ?? input).trim();
    const files = pending.filter((p) => p.file).map((p) => p.file!);
    if ((!content && !files.length) || streaming !== null || uploading) return;
    let convId = activeId;
    try {
      if (!convId) {
        const r = await api<{ conversation: Conversation }>('/api/conversations', { method: 'POST', body: {} });
        convId = r.conversation.id;
        skipLoad.current = convId;
        navigate(`/assistant?c=${convId}`, true);
      }
    } catch (e) { toast(errorText(e, t), 'error'); return; }
    // optimistic user message
    setMessages((m) => [...m, { id: -1, role: 'user', content, attachments: files, createdAt: '' }]);
    setInput('');
    setPending([]);
    await run(convId!, { content, fileIds: files.map((f) => f.id), mode: modeOverride || mode });
  };

  const retry = () => { if (activeId && streaming === null) { setMessages((m) => (m[m.length - 1]?.role === 'assistant' ? m.slice(0, -1) : m)); run(activeId, { retry: true }); } };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  };

  const renameConv = async (c: Conversation) => {
    const title = await confirm({ title: t('assistant.rename'), input: { label: t('assistant.renamePrompt') }, confirmLabel: t('common.save') });
    if (!title) return;
    try { await api(`/api/conversations/${c.id}`, { method: 'PATCH', body: { title } }); toast(t('assistant.renamed')); invalidate('conversations'); }
    catch (e) { toast(errorText(e, t), 'error'); }
  };
  const deleteConv = async (c: Conversation) => {
    const ok = await confirm({ title: t('assistant.deleteTitle'), text: t('assistant.deleteText'), danger: true, confirmLabel: t('common.delete') });
    if (!ok) return;
    try {
      await api(`/api/conversations/${c.id}`, { method: 'DELETE' });
      toast(t('assistant.deleted'));
      invalidate('conversations');
      if (c.id === activeId) newChat();
    } catch (e) { toast(errorText(e, t), 'error'); }
  };

  const configured = status.data?.configured;
  const examples = tl<string[]>('assistant.examples');
  const exampleModes: Mode[] = ['explain', 'solve', 'chat', 'check'];
  const followUp = (kind: 'simpler' | 'similar' | 'quiz') => send(t(`assistant.fu.${kind}Text`), kind === 'similar' ? 'solve' : kind);
  const lastIsAssistant = messages[messages.length - 1]?.role === 'assistant';
  const activeConv = useMemo(() => convs.data?.conversations.find((c) => c.id === activeId), [convs.data, activeId]);

  return (
    <div className="chat">
      <aside className={cx('chat-list', listOpen && 'open')} aria-label={t('assistant.conversations')}>
        <div className="chat-list-head">
          <Button variant="primary" className="w-full" icon={<LuPlus />} onClick={newChat}>{t('assistant.newChat')}</Button>
          <label className="search sm">
            <LuSearch aria-hidden />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('assistant.searchChats')} aria-label={t('assistant.searchChats')} />
          </label>
        </div>
        <ul className="conv-list">
          {convs.data?.conversations.length === 0 && <li className="muted small pad">{t('assistant.noChats')}</li>}
          {convs.data?.conversations.map((c) => (
            <li key={c.id}>
              <ConvItem c={c} active={c.id === activeId} onOpen={() => { navigate(`/assistant?c=${c.id}`); setListOpen(false); }}
                onRename={() => renameConv(c)} onDelete={() => deleteConv(c)} untitled={t('assistant.untitled')} />
            </li>
          ))}
        </ul>
      </aside>
      {listOpen && <div className="chat-scrim" onClick={() => setListOpen(false)} aria-hidden />}

      <section className="chat-main">
        <div className="chat-top">
          <IconButton label={t('assistant.conversations')} className="chat-list-toggle" onClick={() => setListOpen(true)}><LuPanelLeft /></IconButton>
          <h1 className="chat-title">{activeConv?.title || t('assistant.title')}</h1>
          {configured && status.data?.model && <span className="muted small hide-sm">{t('assistant.providerInfo', { model: status.data.model })}</span>}
        </div>

        <div className="chat-scroll" ref={scrollRef}>
          {status.data && !configured && (
            <div className="setup-card">
              <LuKeyRound aria-hidden />
              <div>
                <h2>{t('assistant.notConfiguredTitle')}</h2>
                <p>{t('assistant.notConfiguredText')}</p>
                <p className="muted small">{t('assistant.notConfiguredSteps')}</p>
              </div>
            </div>
          )}
          {loadingMsgs && <div className="center pad"><Spinner label={t('common.loading')} /></div>}
          {!loadingMsgs && messages.length === 0 && streaming === null && (
            <div className="chat-welcome">
              <div className="welcome-ic" aria-hidden><LuSparkles /></div>
              <h2>{t('assistant.welcomeTitle')}</h2>
              <p className="muted">{t('assistant.welcomeText')}</p>
              <div className="examples">
                {examples.map((ex, i) => <button key={ex} className="example" disabled={!configured} onClick={() => send(ex, exampleModes[i])}>{ex}</button>)}
              </div>
            </div>
          )}
          <div className="msgs">
            {messages.map((m, i) => (
              <MessageView key={m.id + ':' + i} m={m} userName={user?.name || ''} avatar={user?.avatar || null}
                onRetry={i === messages.length - 1 && m.role === 'assistant' && streaming === null ? retry : undefined}
                onFollowUp={i === messages.length - 1 && m.role === 'assistant' && streaming === null && configured ? followUp : undefined} />
            ))}
            {streaming !== null && (
              <div className="msg assistant">
                <div className="msg-av ai" aria-hidden><LuSparkles /></div>
                <div className="msg-body">
                  {streaming ? <Markdown text={streaming} /> : <Thinking />}
                </div>
              </div>
            )}
            {chatError && (
              <div className="chat-error" role="alert">
                <span>{chatError}</span>
                {activeId && !lastIsAssistant && messages.length > 0 && <Button size="sm" icon={<LuRefreshCw />} onClick={retry}>{t('assistant.retry')}</Button>}
              </div>
            )}
          </div>
        </div>

        <div className="composer-wrap">
          {pending.length > 0 && (
            <div className="pending-files">
              {pending.map((p) => (
                <div key={p.key} className="pfile">
                  {/\.(png|jpe?g|webp)$/i.test(p.name) ? <LuImage aria-hidden /> : <LuFileText aria-hidden />}
                  <div className="pfile-info">
                    <span className="pfile-name">{p.name}</span>
                    <span className="muted small">
                      {p.file ? (p.file.mime.startsWith('image/') ? fmtBytes(p.size)
                        : p.file.textChars ? t('assistant.textExtracted', { n: p.file.textChars }) : t('assistant.noTextExtracted'))
                        : t('assistant.uploading', { name: '', pct: p.pct })}
                    </span>
                    {!p.file && <div className="pbar"><div style={{ width: `${p.pct}%` }} /></div>}
                  </div>
                  <button className="pfile-x" aria-label={t('common.delete')} onClick={() => setPending((x) => x.filter((y) => y.key !== p.key))}><LuX /></button>
                </div>
              ))}
            </div>
          )}
          <div className="modes" role="toolbar" aria-label={t('assistant.modesLabel')}>
            {MODES.map(({ m, icon: Icon }) => (
              <button key={m} className={cx('mode-chip', mode === m && 'on')} aria-pressed={mode === m} disabled={!configured}
                onClick={() => { setMode(mode === m ? 'chat' : m); taRef.current?.focus(); }} title={t(`assistant.modeHint.${m}`)}>
                <Icon aria-hidden /> {t(`assistant.mode.${m}`)}
              </button>
            ))}
            <div className="select-wrap mode-subject">
              <select className="input select" value={subject} onChange={(e) => setSubject(e.target.value)} aria-label={t('tasks.subject')} disabled={!configured}>
                <option value="">{t('assistant.anySubject')}</option>
                {SUBJECTS.map((x) => <option key={x} value={x}>{t(`subjects.${x}`)}</option>)}
              </select>
            </div>
          </div>
          <div className={cx('composer', !configured && 'disabled')}
            onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (configured && e.dataTransfer.files.length) addFiles(e.dataTransfer.files); }}>
            <IconButton label={t('assistant.attach')} onClick={() => fileRef.current?.click()} disabled={!configured}><LuPaperclip /></IconButton>
            <input ref={fileRef} type="file" hidden multiple accept={EXT.join(',')} onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ''; }} />
            <textarea ref={taRef} rows={1} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={onKey}
              placeholder={mode === 'chat' ? t('assistant.placeholder') : t(`assistant.modePh.${mode}`)} aria-label={t('assistant.placeholder')} disabled={!configured} maxLength={20000}
              onPaste={(e) => { const f = Array.from(e.clipboardData.files); if (f.length) { e.preventDefault(); addFiles(f); } }} />
            <button className={cx('chip-toggle', useTasks && 'on')} onClick={() => setUseTasks((v) => !v)} title={t('assistant.useTasksHint')} aria-pressed={useTasks} disabled={!configured}>
              <LuListChecks aria-hidden /> <span className="hide-sm">{t('assistant.useTasks')}</span>
            </button>
            {streaming !== null
              ? <IconButton label={t('assistant.stop')} className="send stop" onClick={() => abortRef.current?.abort()}><LuSquare /></IconButton>
              : <IconButton label={t('assistant.send')} className="send" onClick={() => send()} disabled={!configured || uploading || (!input.trim() && !pending.some((p) => p.file))}><LuArrowUp /></IconButton>}
          </div>
        </div>
      </section>
    </div>
  );
}

/** Typing dots; after a while explains that free AI models can be slow (so it never looks frozen). */
function Thinking() {
  const { t } = useI18n();
  const [sec, setSec] = useState(0);
  useEffect(() => { const id = setInterval(() => setSec((x) => x + 1), 1000); return () => clearInterval(id); }, []);
  return (
    <div className="thinking">
      <span className="typing" aria-label={t('assistant.thinking')}><i /><i /><i /></span>
      {sec >= 8 && <span className="muted small">{t(sec >= 35 ? 'assistant.slowSwitch' : 'assistant.slow', { s: sec })}</span>}
    </div>
  );
}

function ConvItem({ c, active, onOpen, onRename, onDelete, untitled }: { c: Conversation; active: boolean; onOpen: () => void; onRename: () => void; onDelete: () => void; untitled: string }) {
  const { t } = useI18n();
  const [menu, setMenu] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const on = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener('mousedown', on);
    return () => document.removeEventListener('mousedown', on);
  }, [menu]);
  return (
    <div className={cx('conv', active && 'active')} ref={ref}>
      <button className="conv-open" onClick={onOpen}><LuMessageSquare aria-hidden /><span>{c.title || untitled}</span></button>
      <IconButton label={t('common.details')} className="conv-more" onClick={() => setMenu((m) => !m)}><LuEllipsisVertical /></IconButton>
      {menu && (
        <div className="popover menu-pop conv-menu" role="menu">
          <button className="menu-item" role="menuitem" onClick={() => { setMenu(false); onRename(); }}><LuPencil /> {t('assistant.rename')}</button>
          <button className="menu-item danger-text" role="menuitem" onClick={() => { setMenu(false); onDelete(); }}><LuTrash2 /> {t('common.delete')}</button>
        </div>
      )}
    </div>
  );
}

function MessageView({ m, userName, avatar, onRetry, onFollowUp }: { m: Message; userName: string; avatar: string | null; onRetry?: () => void; onFollowUp?: (k: 'simpler' | 'similar' | 'quiz') => void }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(m.content); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* ignore */ }
  };
  if (m.role === 'user') {
    return (
      <div className="msg user">
        <div className="msg-body">
          {m.attachments.length > 0 && (
            <div className="msg-files">
              {m.attachments.map((a) => a.mime.startsWith('image/') && a.id
                ? <img key={a.id} src={`/api/files/${a.id}`} alt={a.name} className="msg-img" loading="lazy" />
                : <span key={a.id} className="file-chip"><LuFileText aria-hidden /> {a.name}</span>)}
            </div>
          )}
          {m.content && <div className="pre-wrap">{m.content}</div>}
        </div>
        <div className="msg-av" aria-hidden><Avatar user={{ name: userName || '?', avatar }} size={32} /></div>
      </div>
    );
  }
  return (
    <div className="msg assistant">
      <div className="msg-av ai" aria-hidden><LuSparkles /></div>
      <div className="msg-body">
        <Markdown text={m.content} />
        <div className="msg-actions">
          <button onClick={copy} aria-label={t('assistant.copy')}>{copied ? <LuCheck /> : <LuCopy />} {copied ? t('common.copied') : t('assistant.copy')}</button>
          {onRetry && <button onClick={onRetry} aria-label={t('assistant.retry')}><LuRefreshCw /> {t('assistant.retry')}</button>}
        </div>
        {onFollowUp && (
          <div className="followups">
            <button onClick={() => onFollowUp('simpler')}><LuBaby aria-hidden /> {t('assistant.fu.simpler')}</button>
            <button onClick={() => onFollowUp('similar')}><LuRepeat aria-hidden /> {t('assistant.fu.similar')}</button>
            <button onClick={() => onFollowUp('quiz')}><LuCircleHelp aria-hidden /> {t('assistant.fu.quiz')}</button>
          </div>
        )}
      </div>
    </div>
  );
}

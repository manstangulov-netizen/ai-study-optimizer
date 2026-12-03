import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { z } from 'zod';
import { db, UPLOAD_DIR } from './db.ts';
import { HttpError, validate, type Router } from './http.ts';
import { getUser } from './auth.ts';
import { aiConfig, AiError, ensureModel, streamChat, testConnection, type ChatMsg, type Part } from './ai.ts';
import { SUBJECTS, SUBJECT_NAMES, nowLocal, safeJson } from './util.ts';
import { availabilityFromUser } from './availability.ts';
import { extractText } from './extract.ts';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED: Record<string, { mimes: string[]; magic?: (b: Buffer) => boolean }> = {
  '.jpg': { mimes: ['image/jpeg'], magic: (b) => b[0] === 0xff && b[1] === 0xd8 },
  '.jpeg': { mimes: ['image/jpeg'], magic: (b) => b[0] === 0xff && b[1] === 0xd8 },
  '.png': { mimes: ['image/png'], magic: (b) => b.subarray(0, 4).toString('hex') === '89504e47' },
  '.webp': { mimes: ['image/webp'], magic: (b) => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP' },
  '.pdf': { mimes: ['application/pdf'], magic: (b) => b.subarray(0, 5).toString() === '%PDF-' },
  '.docx': { mimes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'], magic: (b) => b[0] === 0x50 && b[1] === 0x4b },
  '.txt': { mimes: ['text/plain'] },
};
const CONTEXT_CHARS = 60_000;
const MAX_ATTACH_MESSAGES = 6;
const DOC_TEXT_LIMIT = 40_000;

function fileOut(f: any) {
  return { id: f.id, name: f.name, mime: f.mime, size: f.size, textChars: f.extracted_text ? f.extracted_text.length : 0 };
}
function ownConv(userId: number, id: string) {
  const c = db.prepare('SELECT * FROM conversations WHERE id = ? AND user_id = ?').get(Number(id), userId);
  if (!c) throw new HttpError(404, 'NOT_FOUND');
  return c as any;
}
function msgOut(m: any) {
  return { id: m.id, role: m.role, content: m.content, attachments: safeJson(m.attachments, []), createdAt: m.created_at };
}

export function registerChatRoutes(r: Router) {
  r.get('/api/ai/status', async () => {
    await ensureModel();
    const c = aiConfig();
    return { configured: c.configured, provider: c.provider, model: c.model, vision: c.vision, nativePdf: c.nativePdf, keyHint: c.keyHint };
  });
  r.post('/api/ai/test', async () => testConnection());

  // ---------- files ----------
  r.post('/api/files', async (ctx) => {
    const b = validate(z.object({
      name: z.string().trim().min(1).max(200),
      mime: z.string().max(120),
      data: z.string().min(1),
    }), ctx.body);
    const ext = path.extname(b.name).toLowerCase();
    const rule = ALLOWED[ext];
    if (!rule) throw new HttpError(415, 'FILE_TYPE_NOT_ALLOWED');
    const buf = Buffer.from(b.data, 'base64');
    if (buf.length === 0) throw new HttpError(400, 'FILE_EMPTY');
    if (buf.length > MAX_FILE_BYTES) throw new HttpError(413, 'FILE_TOO_LARGE');
    if (rule.magic && !rule.magic(buf)) throw new HttpError(415, 'FILE_CONTENT_MISMATCH');
    const mime = rule.mimes[0];
    let text: string | null = null;
    try { text = await extractText(ext, buf); } catch { text = null; }
    const storage = crypto.randomBytes(16).toString('hex') + ext;
    fs.writeFileSync(path.join(UPLOAD_DIR, storage), buf);
    const safeName = b.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_');
    const info = db.prepare('INSERT INTO files (user_id, name, mime, size, storage_name, extracted_text) VALUES (?, ?, ?, ?, ?, ?)')
      .run(ctx.userId!, safeName, mime, buf.length, storage, text);
    return { file: fileOut(db.prepare('SELECT * FROM files WHERE id = ?').get(info.lastInsertRowid)) };
  }, { bodyLimit: Math.ceil(MAX_FILE_BYTES * 1.4) + 4096 });

  r.get('/api/files/:id', (ctx) => {
    const f = db.prepare('SELECT * FROM files WHERE id = ? AND user_id = ?').get(Number(ctx.params.id), ctx.userId!) as any;
    if (!f) throw new HttpError(404, 'NOT_FOUND');
    const p = path.join(UPLOAD_DIR, f.storage_name);
    if (!fs.existsSync(p)) throw new HttpError(404, 'NOT_FOUND');
    const inline = f.mime.startsWith('image/');
    ctx.res.writeHead(200, {
      'Content-Type': f.mime,
      'Content-Length': f.size,
      'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
    });
    fs.createReadStream(p).pipe(ctx.res);
    return undefined;
  });

  // ---------- conversations ----------
  r.get('/api/conversations', (ctx) => {
    const q = (ctx.query.get('q') || '').trim().slice(0, 100);
    const rows = q
      ? db.prepare(`SELECT DISTINCT c.* FROM conversations c LEFT JOIN messages m ON m.conversation_id = c.id
          WHERE c.user_id = ? AND (c.title LIKE ? OR m.content LIKE ?) ORDER BY c.updated_at DESC LIMIT 200`)
        .all(ctx.userId!, `%${q}%`, `%${q}%`)
      : db.prepare('SELECT * FROM conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 200').all(ctx.userId!);
    return { conversations: (rows as any[]).map((c) => ({ id: c.id, title: c.title, updatedAt: c.updated_at })) };
  });

  r.post('/api/conversations', (ctx) => {
    const b = validate(z.object({ title: z.string().trim().max(100).optional() }), ctx.body);
    const info = db.prepare('INSERT INTO conversations (user_id, title) VALUES (?, ?)').run(ctx.userId!, b.title || '');
    const c = db.prepare('SELECT * FROM conversations WHERE id = ?').get(info.lastInsertRowid) as any;
    return { conversation: { id: c.id, title: c.title, updatedAt: c.updated_at } };
  });

  r.patch('/api/conversations/:id', (ctx) => {
    const c = ownConv(ctx.userId!, ctx.params.id);
    const b = validate(z.object({ title: z.string().trim().min(1, 'TITLE_REQUIRED').max(100) }), ctx.body);
    db.prepare('UPDATE conversations SET title = ? WHERE id = ?').run(b.title, c.id);
    return { ok: true };
  });

  r.delete('/api/conversations/:id', (ctx) => {
    const c = ownConv(ctx.userId!, ctx.params.id);
    db.prepare('DELETE FROM conversations WHERE id = ?').run(c.id);
    return { ok: true };
  });

  r.get('/api/conversations/:id/messages', (ctx) => {
    const c = ownConv(ctx.userId!, ctx.params.id);
    const rows = db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY id').all(c.id);
    return { messages: rows.map(msgOut) };
  });

  // Send a message (or retry the last answer) and stream the reply as Server-Sent Events.
  r.post('/api/conversations/:id/messages', async (ctx) => {
    const c = ownConv(ctx.userId!, ctx.params.id);
    const b = validate(z.object({
      content: z.string().max(20_000, 'MESSAGE_TOO_LONG').default(''),
      fileIds: z.array(z.number().int()).max(5, 'TOO_MANY_FILES').default([]),
      useTasks: z.boolean().default(false),
      retry: z.boolean().default(false),
      mode: z.enum(['chat', 'explain', 'solve', 'check', 'quiz', 'summary', 'simpler']).default('chat'),
      subject: z.enum(SUBJECTS).nullable().default(null),
    }), ctx.body);
    const cfg = aiConfig();
    if (!cfg.configured) throw new HttpError(503, 'AI_NOT_CONFIGURED');
    const u = getUser(ctx.userId!);

    // validate attachments before saving anything
    const files = b.fileIds.map((id) => {
      const f = db.prepare('SELECT * FROM files WHERE id = ? AND user_id = ?').get(id, u.id) as any;
      if (!f) throw new HttpError(404, 'FILE_NOT_FOUND');
      return f;
    });
    for (const f of files) {
      if (f.mime.startsWith('image/') && !cfg.vision) throw new HttpError(422, 'AI_NO_VISION');
      if (f.mime === 'application/pdf' && !cfg.nativePdf && !f.extracted_text) throw new HttpError(422, 'AI_PDF_NO_TEXT');
    }

    let userMsgId: number | null = null;
    if (b.retry) {
      const last = db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 1').get(c.id) as any;
      if (!last) throw new HttpError(400, 'NOTHING_TO_RETRY');
      if (last.role === 'assistant') db.prepare('DELETE FROM messages WHERE id = ?').run(last.id);
    } else {
      if (!b.content.trim() && !files.length) throw new HttpError(400, 'VALIDATION_ERROR', undefined, { content: 'MESSAGE_EMPTY' });
      const att = files.map(fileOut);
      const info = db.prepare('INSERT INTO messages (conversation_id, role, content, attachments) VALUES (?, ?, ?, ?)')
        .run(c.id, 'user', b.content.trim(), JSON.stringify(att));
      userMsgId = Number(info.lastInsertRowid);
      if (!c.title) {
        const title = (b.content.trim() || files[0]?.name || '…').replace(/\s+/g, ' ').slice(0, 60);
        db.prepare('UPDATE conversations SET title = ? WHERE id = ?').run(title, c.id);
      }
    }
    db.prepare("UPDATE conversations SET updated_at = datetime('now') WHERE id = ?").run(c.id);

    const history = buildHistory(c.id);
    const system = systemPrompt(u, b.useTasks, b.mode, b.subject);

    const res = ctx.res;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    if (userMsgId) send('user', msgOut(db.prepare('SELECT * FROM messages WHERE id = ?').get(userMsgId)));

    const abort = new AbortController();
    res.on('close', () => { if (!res.writableEnded) abort.abort(); });

    let full = '';
    try {
      full = await streamChat(system, history, (t) => send('delta', { t }), abort.signal);
      if (!full.trim()) throw new AiError('AI_EMPTY_RESPONSE');
      const info = db.prepare('INSERT INTO messages (conversation_id, role, content) VALUES (?, ?, ?)').run(c.id, 'assistant', full);
      send('done', msgOut(db.prepare('SELECT * FROM messages WHERE id = ?').get(info.lastInsertRowid)));
    } catch (e: any) {
      const code = e instanceof AiError ? e.code : 'AI_PROVIDER_ERROR';
      // log without secrets: only code + truncated provider detail
      console.error(`[ai] ${code}: ${String(e?.message || '').slice(0, 300)}`);
      if (!abort.signal.aborted) send('error', { code });
    }
    res.end();
    return undefined;
  });
}

function buildHistory(convId: number): ChatMsg[] {
  const rows = db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY id').all(convId) as any[];
  const out: ChatMsg[] = [];
  let budget = CONTEXT_CHARS;
  const userIdxs = rows.map((r, i) => (r.role === 'user' ? i : -1)).filter((i) => i >= 0);
  const withFiles = new Set(userIdxs.slice(-MAX_ATTACH_MESSAGES));
  for (let i = rows.length - 1; i >= 0; i--) {
    const m = rows[i];
    const parts: Part[] = [];
    const att = safeJson<any[]>(m.attachments, []);
    for (const a of att) {
      const f = db.prepare('SELECT * FROM files WHERE id = ?').get(a.id) as any;
      if (!f) continue;
      const include = withFiles.has(i);
      if (f.mime.startsWith('image/')) {
        if (include) {
          parts.push({ type: 'text', text: `[Image: ${f.name}]` });
          parts.push({ type: 'image', mime: f.mime, data: fs.readFileSync(path.join(UPLOAD_DIR, f.storage_name)).toString('base64') });
        } else parts.push({ type: 'text', text: `[Earlier image: ${f.name}]` });
      } else if (f.mime === 'application/pdf' && include && aiConfig().nativePdf) {
        parts.push({ type: 'pdf', name: f.name, data: fs.readFileSync(path.join(UPLOAD_DIR, f.storage_name)).toString('base64') });
      } else {
        const text = (f.extracted_text || '').slice(0, include ? DOC_TEXT_LIMIT : 2000);
        parts.push({ type: 'text', text: `[Document: ${f.name}]\n${text || '(no extractable text)'}${(f.extracted_text || '').length > text.length ? '\n[…truncated]' : ''}` });
      }
    }
    const textLen = m.content.length + parts.reduce((a, p) => a + (p.type === 'text' ? p.text.length : 0), 0);
    if (budget - textLen < 0 && out.length >= 2) break;
    budget -= textLen;
    if (m.content) parts.push({ type: 'text', text: m.content });
    if (!parts.length) parts.push({ type: 'text', text: '…' });
    out.unshift({ role: m.role === 'assistant' ? 'assistant' : 'user', parts });
  }
  // providers require the conversation to start with a user turn and alternate roles
  while (out.length && out[0].role !== 'user') out.shift();
  const merged: ChatMsg[] = [];
  for (const m of out) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === m.role) prev.parts.push(...m.parts);
    else merged.push({ role: m.role, parts: [...m.parts] });
  }
  return merged;
}

const MODE_INSTRUCTIONS: Record<string, string> = {
  chat: '',
  explain: `MODE: EXPLAIN A TOPIC. Structure the answer:
1) "Коротко" — the idea in 1–2 simple sentences.
2) The explanation step by step, from simple to complex, with an everyday analogy.
3) A fully worked example (with numbers when the subject allows).
4) Typical mistakes students make (1–3 bullets).
5) "Проверь себя" — 2–3 short questions (answers hidden at the very end under a "Ответы" heading).`,
  solve: `MODE: SOLVE STEP BY STEP. Restate what is given and what must be found. Name the rule/formula/theorem used and why.
Solve in numbered steps, one action per step, showing every calculation. Give a clear final answer in bold.
Finish with a quick check of the result (substitution, units, common sense) and one similar practice task.`,
  check: `MODE: CHECK MY SOLUTION. Act as a kind but precise teacher. Go through the student's work line by line,
mark what is correct (✅) and what is wrong (❌), explain WHY each error is an error, show the corrected version,
then give an overall verdict and one tip to avoid the mistake next time. Do not just rewrite everything silently.`,
  quiz: `MODE: MINI-TEST. Create a short test on the topic (5 questions, mixed difficulty, multiple choice A–D or short answer).
Do NOT show the answers yet. Ask the student to reply with their answers; when they do, grade each one, explain mistakes and give a score.`,
  summary: `MODE: SUMMARY / CHEAT SHEET. Produce a compact study summary: key definitions, formulas/dates/rules in a table or list,
a short example, and a "Запомни" block with 3–5 must-know points. Keep it scannable for revision before a test.`,
  simpler: `MODE: EXPLAIN SIMPLER. The student did not understand. Explain again much more simply, like to a 12-year-old:
short sentences, no jargon (or define every term), one vivid analogy, one tiny example. Then ask one easy question to check understanding.`,
};

function systemPrompt(u: any, useTasks: boolean, mode = 'chat', subject: string | null = null): string {
  const lang = u.language === 'en' ? 'English' : 'Russian';
  const now = nowLocal(u.timezone);
  const subj = subject ? SUBJECT_NAMES[subject]?.[u.language === 'en' ? 'en' : 'ru'] : null;
  let s = `You are "AI STUDY OPTIMIZER" — a friendly, expert personal tutor for school students in grades 7–11 in Kazakhstan.
Student: ${u.name}${u.grade ? `, grade ${u.grade}` : ''}. Local date/time: ${now.replace('T', ' ')}.
Language: reply in ${lang} unless the student writes in another language or asks for one.
${subj ? `Current subject: ${subj}. Use the terminology and level of the Kazakhstan school curriculum for this subject.` : ''}

HOW YOU TEACH
- Your goal is understanding, not just answers. Adapt depth to grade ${u.grade || '7–11'}: clear words, short paragraphs, define new terms.
- For problems: show the full reasoning step by step and the final answer. If the student only wants a hint, give a hint first.
- Use concrete examples, analogies from everyday life, and (for science/maths) numbers and units.
- Check correctness carefully; if something is ambiguous, say what you assume. Never invent facts, dates or formulas — say when unsure.
- Be warm and encouraging, never condescending. Praise effort, point out mistakes kindly and precisely.
- End longer explanations with one short follow-up offer (e.g. a practice task or a mini-test).
- You can also help with any other question: programming, languages, essays, summaries, productivity, general knowledge.

FORMATTING
- Markdown with headings only when the answer is long; bullets and numbered steps; **bold** key terms and final answers.
- Maths/physics/chemistry: LaTeX — inline $...$, display $$...$$ (e.g. $$x=\\frac{-b\\pm\\sqrt{D}}{2a}$$). Chemical formulas like $\\mathrm{H_2SO_4}$.
- Code in fenced blocks with a language tag. Tables for comparisons, dates and formulas.
- Attached images/files: read them carefully, transcribe the relevant task first, then solve/explain. If unreadable, say so.`;
  if (MODE_INSTRUCTIONS[mode]) s += `\n\n${MODE_INSTRUCTIONS[mode]}`;
  if (useTasks) {
    const tasks = db.prepare('SELECT * FROM tasks WHERE user_id = ? AND completed = 0 ORDER BY deadline LIMIT 40').all(u.id) as any[];
    const lines = tasks.map((t) => `- ${t.title} | ${SUBJECT_NAMES[t.subject]?.[u.language === 'en' ? 'en' : 'ru'] || t.subject} | ${t.task_type} | deadline ${t.deadline.replace('T', ' ')} | ~${t.duration_minutes} min | difficulty ${t.difficulty} | importance ${t.priority}`);
    const a = availabilityFromUser(u);
    const dn = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const week = [1, 2, 3, 4, 5, 6, 0].map((d) => {
      const day = a.week[String(d)];
      const acts = a.activities.filter((x) => !x.date && x.days.includes(d)).map((x) => `${x.name} ${x.start}-${x.end}`);
      return `${dn[d]}: ${day?.on ? day.windows.map((w) => `${w.start}-${w.end}`).join(', ') : 'no study'}${acts.length ? ` (busy: ${acts.join(', ')})` : ''}`;
    }).join('; ');
    s += `\n\nThe student asked you to use their task list. Unfinished tasks (${tasks.length}):\n${lines.join('\n') || '(none)'}\nFree time for homework by day: ${week}. Study blocks of ${a.sessionMinutes} min with ${a.breakMinutes} min breaks.`;
  }
  return s;
}

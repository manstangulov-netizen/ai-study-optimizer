import crypto from 'node:crypto';
import { z } from 'zod';
import { db } from './db.ts';
import { HttpError, parseCookies, validate, type Ctx, type Router } from './http.ts';
import { isValidTz, safeJson } from './util.ts';
import fs from 'node:fs';
import path from 'node:path';
import { UPLOAD_DIR } from './db.ts';

const COOKIE = 'aso_session';
const SESSION_DAYS = 30;

export function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
export function verifyPassword(pw: string, stored: string): boolean {
  const [alg, saltHex, hashHex] = stored.split('$');
  if (alg !== 'scrypt' || !saltHex || !hashHex) return false;
  const hash = crypto.scryptSync(pw, Buffer.from(saltHex, 'hex'), 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(hashHex, 'hex');
  return expected.length === hash.length && crypto.timingSafeEqual(hash, expected);
}
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

function createSession(ctx: Ctx, userId: number) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = Date.now() + SESSION_DAYS * 86400000;
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(sha(token), userId, expires);
  const secure = process.env.COOKIE_SECURE === 'true' || process.env.REPL_ID ? '; Secure' : '';
  ctx.res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`);
}
function clearCookie(ctx: Ctx) {
  ctx.res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
}

export function authenticate(ctx: Ctx): number | undefined {
  const token = parseCookies(ctx.req)[COOKIE];
  if (!token) return undefined;
  const row = db.prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?').get(sha(token)) as
    | { user_id: number; expires_at: number } | undefined;
  if (!row) return undefined;
  if (row.expires_at < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
    return undefined;
  }
  return row.user_id;
}

// --- simple in-memory brute-force protection ---
const attempts = new Map<string, { n: number; until: number }>();
function checkRate(key: string) {
  const a = attempts.get(key);
  if (a && a.until > Date.now() && a.n >= 8) throw new HttpError(429, 'TOO_MANY_ATTEMPTS');
}
function failRate(key: string) {
  const a = attempts.get(key);
  if (!a || a.until < Date.now()) attempts.set(key, { n: 1, until: Date.now() + 15 * 60000 });
  else a.n++;
}

export const passwordSchema = z.string().min(8, 'PASSWORD_TOO_SHORT').max(128, 'PASSWORD_TOO_LONG')
  .refine((s) => /[A-Za-zА-Яа-яЁё]/.test(s) && /\d/.test(s), 'PASSWORD_WEAK');
const emailSchema = z.string().trim().toLowerCase().email('EMAIL_INVALID').max(200);
const nameSchema = z.string().trim().min(2, 'NAME_TOO_SHORT').max(60, 'NAME_TOO_LONG');
const langSchema = z.enum(['ru', 'en']);
const tzSchema = z.string().max(64).refine(isValidTz, 'TZ_INVALID');

export function publicUser(u: any) {
  return {
    id: u.id, name: u.name, email: u.email, grade: u.grade, language: u.language, theme: u.theme,
    avatar: u.avatar, timezone: u.timezone,
    sessionMinutes: u.session_minutes, breakMinutes: u.break_minutes,
    planGeneratedAt: u.plan_generated_at,
    scheduleSet: !!u.schedule_set,
    createdAt: u.created_at,
  };
}
export function getUser(id: number) {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!u) throw new HttpError(401, 'UNAUTHORIZED');
  return u as any;
}

export function registerAuthRoutes(r: Router) {
  r.post('/api/auth/register', (ctx) => {
    const b = validate(z.object({
      name: nameSchema, email: emailSchema, password: passwordSchema,
      grade: z.coerce.number().int().min(7).max(11).optional().nullable(),
      language: langSchema.default('ru'), timezone: tzSchema.optional(),
    }), ctx.body);
    const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(b.email);
    if (exists) throw new HttpError(409, 'EMAIL_TAKEN');
    const info = db.prepare(
      'INSERT INTO users (name, email, password_hash, grade, language, timezone) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(b.name, b.email, hashPassword(b.password), b.grade ?? null, b.language, b.timezone || 'Asia/Almaty');
    const id = Number(info.lastInsertRowid);
    createSession(ctx, id);
    return { user: publicUser(getUser(id)) };
  }, { auth: false });

  r.post('/api/auth/login', (ctx) => {
    const b = validate(z.object({ email: emailSchema, password: z.string().min(1).max(128), timezone: tzSchema.optional() }), ctx.body);
    const key = `${ctx.req.socket.remoteAddress}|${b.email}`;
    checkRate(key);
    const u = db.prepare('SELECT * FROM users WHERE email = ?').get(b.email) as any;
    if (!u || !verifyPassword(b.password, u.password_hash)) {
      failRate(key);
      throw new HttpError(401, 'INVALID_CREDENTIALS');
    }
    attempts.delete(key);
    if (b.timezone && b.timezone !== u.timezone) db.prepare('UPDATE users SET timezone = ? WHERE id = ?').run(b.timezone, u.id);
    createSession(ctx, u.id);
    return { user: publicUser(getUser(u.id)) };
  }, { auth: false });

  r.post('/api/auth/logout', (ctx) => {
    const token = parseCookies(ctx.req)[COOKIE];
    if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
    clearCookie(ctx);
    return { ok: true };
  }, { auth: false });

  r.get('/api/auth/me', (ctx) => {
    const id = authenticate(ctx);
    return { user: id ? publicUser(getUser(id)) : null };
  }, { auth: false });

  r.patch('/api/settings/profile', (ctx) => {
    const b = validate(z.object({
      name: nameSchema.optional(),
      email: emailSchema.optional(),
      grade: z.coerce.number().int().min(7).max(11).nullable().optional(),
      language: langSchema.optional(),
      theme: z.enum(['dark', 'light']).optional(),
      timezone: tzSchema.optional(),
      avatar: z.string().max(200_000).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, 'AVATAR_INVALID').nullable().optional(),
    }), ctx.body);
    if (b.email) {
      const other = db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(b.email, ctx.userId!);
      if (other) throw new HttpError(409, 'EMAIL_TAKEN');
    }
    const map: Record<string, string> = { name: 'name', email: 'email', grade: 'grade', language: 'language', theme: 'theme', timezone: 'timezone', avatar: 'avatar' };
    for (const [k, col] of Object.entries(map)) {
      if ((b as any)[k] !== undefined) db.prepare(`UPDATE users SET ${col} = ? WHERE id = ?`).run((b as any)[k], ctx.userId!);
    }
    return { user: publicUser(getUser(ctx.userId!)) };
  });

  r.post('/api/settings/password', (ctx) => {
    const b = validate(z.object({ currentPassword: z.string().min(1).max(128), newPassword: passwordSchema }), ctx.body);
    const u = getUser(ctx.userId!);
    if (!verifyPassword(b.currentPassword, u.password_hash)) throw new HttpError(400, 'WRONG_PASSWORD', undefined, { currentPassword: 'WRONG_PASSWORD' });
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(b.newPassword), u.id);
    // invalidate other sessions, keep current
    const token = parseCookies(ctx.req)[COOKIE];
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(u.id, sha(token || ''));
    return { ok: true };
  });

  r.delete('/api/settings/account', (ctx) => {
    const b = validate(z.object({ password: z.string().min(1).max(128) }), ctx.body);
    const u = getUser(ctx.userId!);
    if (!verifyPassword(b.password, u.password_hash)) throw new HttpError(400, 'WRONG_PASSWORD', undefined, { password: 'WRONG_PASSWORD' });
    const files = db.prepare('SELECT storage_name FROM files WHERE user_id = ?').all(u.id) as { storage_name: string }[];
    for (const f of files) fs.rmSync(path.join(UPLOAD_DIR, f.storage_name), { force: true });
    db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
    clearCookie(ctx);
    return { ok: true };
  });
}

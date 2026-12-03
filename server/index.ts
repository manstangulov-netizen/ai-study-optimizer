import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError, Router, readBody, sendJson, serveStatic, type Ctx } from './http.ts';
import { authenticate, registerAuthRoutes } from './auth.ts';
import { registerRoutes } from './routes.ts';
import { registerChatRoutes } from './chat.ts';
import { registerScheduleRoutes } from './schedule.ts';
import { aiConfig } from './ai.ts';
import './db.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
// In production the bundle lives in dist/, the client in dist/public
const PUBLIC_DIR = path.resolve(process.env.PUBLIC_DIR || path.join(here, here.endsWith('dist') ? 'public' : '../dist/public'));
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

const router = new Router();
registerAuthRoutes(router);
registerRoutes(router);
registerChatRoutes(router);
registerScheduleRoutes(router);
router.get('/api/health', () => ({ ok: true }), { auth: false });

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
};

const server = http.createServer(async (req, res) => {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  const url = new URL(req.url || '/', 'http://localhost');
  const pathname = url.pathname;

  if (!pathname.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED' });
    if (!serveStatic(PUBLIC_DIR, pathname, res)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(pathname === '/' ? 'Client is not built yet. Run: npm run build' : 'Not found');
    }
    return;
  }

  const m = router.match(req.method || 'GET', pathname);
  if (!m) return sendJson(res, 404, { error: 'NOT_FOUND' });

  const ctx: Ctx = { req, res, params: m.params, query: url.searchParams, body: {} };
  try {
    if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'aso') {
      // CSRF defence: state-changing requests must be same-origin calls made by our client
      throw new HttpError(403, 'CSRF_REJECTED');
    }
    if (m.route.opts.auth) {
      const uid = authenticate(ctx);
      if (!uid) throw new HttpError(401, 'UNAUTHORIZED');
      ctx.userId = uid;
    }
    if (req.method !== 'GET') ctx.body = await readBody(req, m.route.opts.bodyLimit ?? 1024 * 1024);
    const result = await m.route.handler(ctx);
    if (result !== undefined) sendJson(res, 200, result);
  } catch (e: any) {
    if (e instanceof HttpError) {
      sendJson(res, e.status, { error: e.code, fields: e.details });
    } else {
      console.error(`[error] ${req.method} ${pathname}:`, e?.message || e);
      if (!res.headersSent) sendJson(res, 500, { error: 'SERVER_ERROR' });
      else res.end();
    }
  }
});

server.listen(PORT, HOST, () => {
  const ai = aiConfig();
  console.log(`AI STUDY OPTIMIZER running on http://localhost:${PORT}`);
  console.log(ai.configured ? `AI: ${ai.provider} (${ai.model})` : 'AI: not configured — put your key into AI_API_KEY in the .env file (the rest of the app works without it)');
});

for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { server.close(); process.exit(0); });

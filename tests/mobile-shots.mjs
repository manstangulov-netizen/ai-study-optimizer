// Screenshots of the week editor and chat on a phone-sized screen (dev helper).
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { startMockAi } from './mock-ai.mjs';
const PORT = 3931, BASE = `http://localhost:${PORT}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aso-m-'));
const mock = await startMockAi(4031);
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'dist/server.mjs'], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dir, AI_API_KEY: 'sk-ant-x', ANTHROPIC_BASE_URL: 'http://localhost:4031' } });
for (let i = 0; i < 50; i++) { try { if ((await fetch(BASE + '/api/health')).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
const b = await chromium.launch();
const p = await (await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage();
const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
await p.goto(BASE + '/register');
await p.fill('#a-name', 'Тест'); await p.fill('#a-email', 'm@t.kz'); await p.fill('#a-pass', 'study2026'); await p.click('button[type=submit]');
await p.waitForSelector('.stats');
await p.goto(BASE + '/settings'); await p.waitForSelector('.week-editor .day-row');
await p.click('text=2 смена');
await p.click('text=Добавить занятие'); await p.fill('#act-name', 'Грэпплинг'); await p.click('.act-form >> text=Готово');
await p.screenshot({ path: 'screenshots/50-m-week.png', fullPage: true });
await p.goto(BASE + '/assistant'); await p.waitForSelector('.modes');
await p.click('.mode-chip >> text=Решить по шагам');
await p.fill('.composer textarea', '2x + 5 = 11');
await p.click('.send'); await p.waitForSelector('.followups');
await p.screenshot({ path: 'screenshots/51-m-chat-modes.png' });
console.log('overflow', await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), 'errors', errs);
await b.close(); srv.kill(); mock.close();

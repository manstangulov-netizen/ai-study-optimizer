// Optional browser test (needs: npm i -D playwright && npx playwright install chromium).
// Walks through the QA workflows from the spec and saves screenshots to ./screenshots.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMockAi } from './mock-ai.mjs';

const PORT = 3921, AI_PORT = 4021, BASE = `http://localhost:${PORT}`;
const OUT = path.resolve('screenshots');
fs.mkdirSync(OUT, { recursive: true });
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aso-e2e-'));
const mock = await startMockAi(AI_PORT);
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'dist/server.mjs'], {
  env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: 'test', ANTHROPIC_BASE_URL: `http://localhost:${AI_PORT}`, ANTHROPIC_MODEL: 'mock-model' },
  stdio: 'inherit',
});
for (let i = 0; i < 50; i++) { try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* wait */ } await new Promise((r) => setTimeout(r, 100)); }

const browser = await chromium.launch();
const errors = [];
const steps = [];
const step = async (name, fn) => {
  try { await fn(); steps.push(['✓', name]); console.log('  ✓', name); }
  catch (e) { steps.push(['✗', name]); console.log('  ✗', name, '\n    ', e.message.split('\n')[0]); }
};
const watch = (page) => {
  page.on('console', (m) => { if (m.type() === 'error' && !/401 \(Unauthorized\)/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
};
const shot = (page, name, full = false) => page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: full });

const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
watch(page);

await step('1. open the app → redirected to login', async () => {
  await page.goto(BASE);
  await page.waitForURL('**/login');
  await shot(page, '01-login');
});
await step('2. register and log in', async () => {
  await page.click('text=Зарегистрироваться');
  await page.click('button[type=submit]');
  await page.waitForSelector('.field-error');
  await shot(page, '02-register-validation');
  await page.fill('#a-name', 'Айгерим Нурланова');
  await page.fill('#a-email', 'aigerim@test.kz');
  await page.fill('#a-pass', 'study2026');
  await page.selectOption('#a-grade', '9');
  await page.click('button[type=submit]');
  await page.waitForURL(BASE + '/');
  await page.waitForSelector('.hero-empty');
  await shot(page, '03-dashboard-empty');
});
await step('3. navigate between every page without reloads', async () => {
  await page.evaluate(() => { window.__noReload = true; });
  for (const [href, sel] of [['/tasks', '.tabs'], ['/planner', '.empty'], ['/priorities', '.empty'], ['/assistant', '.chat'], ['/settings', '.settings-grid'], ['/', '.stats']]) {
    await page.click(`.sidebar a[href="${href}"]`);
    await page.waitForSelector(sel);
  }
  if (!(await page.evaluate(() => window.__noReload))) throw new Error('page reloaded');
});
await step('4. create a task (with validation)', async () => {
  await page.click('.quick-btn >> nth=0');
  await page.click('button[form=task-form]');
  await page.waitForSelector('.modal .field-error');
  await shot(page, '04-task-form-validation');
  await page.fill('#tf-title', 'Контрольная: законы Ньютона');
  await page.selectOption('#tf-subject', 'physics');
  await page.selectOption('#tf-type', 'test');
  await page.fill('input[aria-label="Часов"], .duration input >> nth=0', '2');
  await page.fill('.duration input >> nth=1', '30');
  await page.click('.modal .segmented >> nth=0 >> text=Сложная');
  await page.click('.modal .segmented >> nth=1 >> text=Высокий');
  await page.fill('#tf-desc', 'Равноускоренное движение, графики');
  await shot(page, '05-task-form-filled');
  await page.click('button[form=task-form]');
  await page.waitForSelector('.toast');
  await page.waitForFunction(() => document.querySelector('.stat-value')?.textContent === '1');
});
await step('load sample data', async () => {
  await page.goto(BASE + '/settings');
  await page.click('text=Загрузить пример данных');
  await page.waitForSelector('text=Удалить пример данных');
  await page.goto(BASE + '/');
  await page.waitForSelector('.rec');
  await shot(page, '06-dashboard', true);
});
await step('5. edit a task', async () => {
  await page.goto(BASE + '/tasks');
  await page.waitForSelector('.task-item');
  await shot(page, '07-tasks', true);
  const item = page.locator('.task-item', { hasText: 'Контрольная: законы Ньютона' });
  await item.locator('button[aria-label="Изменить"]').click();
  await page.fill('#tf-title', 'Контрольная: законы Ньютона (глава 2)');
  await page.click('button[form=task-form]');
  await page.waitForSelector('text=Контрольная: законы Ньютона (глава 2)');
});
await step('task details modal', async () => {
  await page.click('.task-item >> text=Контрольная: законы Ньютона (глава 2)');
  await page.waitForSelector('.modal .dl');
  await shot(page, '08-task-details');
  await page.keyboard.press('Escape');
});
await step('7. complete and reopen a task', async () => {
  const item = page.locator('.task-item', { hasText: 'Задачи на Python' });
  await item.locator('.check').click();
  await page.waitForSelector('.task-item.done >> text=Задачи на Python');
  await page.click('.tab >> text=Выполненные');
  await page.waitForSelector('.task-item.done >> text=Задачи на Python');
  await page.locator('.task-item', { hasText: 'Задачи на Python' }).locator('.check').click();
  await page.waitForSelector('.task-item >> text=Задачи на Python', { state: 'detached' });
  await page.click('.tab >> text=Все');
});
await step('8. filter by subject', async () => {
  await page.selectOption('select[aria-label="Предмет"]', 'algebra');
  const n = await page.locator('.task-item').count();
  const texts = await page.locator('.task-item .subject-tag').allTextContents();
  if (!n || texts.some((t) => !t.includes('Алгебра'))) throw new Error('filter failed: ' + texts.join(','));
  await page.click('text=Сбросить фильтры');
});
await step('9. search tasks (title and subject)', async () => {
  await page.fill('input[aria-label="Поиск"]', 'эссе');
  await page.waitForFunction(() => document.querySelectorAll('.task-item').length === 1);
  await page.fill('input[aria-label="Поиск"]', 'география');
  await page.waitForFunction(() => document.querySelectorAll('.task-item').length >= 1);
  await page.fill('input[aria-label="Поиск"]', 'zzzz');
  await page.waitForSelector('text=Нет задач по этим фильтрам');
  await page.fill('input[aria-label="Поиск"]', '');
});
await step('6. delete a task (with confirmation)', async () => {
  const before = await page.locator('.task-item').count();
  await page.locator('.task-item', { hasText: 'Контурная карта' }).locator('button[aria-label="Удалить"]').click();
  await page.waitForSelector('.modal >> text=Удалить задачу?');
  await shot(page, '09-delete-confirm');
  await page.click('.modal-foot .btn-danger');
  await page.waitForFunction((b) => document.querySelectorAll('.task-item').length === b - 1, before);
});
await step('10. generate a study plan', async () => {
  await page.click('.sidebar a[href="/planner"]');
  await page.waitForSelector('.onboard');
  await page.click('.page-actions .btn-primary');
  await page.waitForSelector('.week-grid .sess');
  await page.waitForTimeout(300);
  await shot(page, '10-planner-week', true);
  await page.click('.segmented >> text=День');
  await page.waitForSelector('.day-view');
  await shot(page, '11-planner-day');
  await page.click('.segmented >> text=Неделя');
});
await step('11. edit a planned session', async () => {
  await page.locator('.week-grid button.sess').first().click();
  await page.waitForSelector('.modal >> text=Изменить занятие');
  await shot(page, '12-session-edit');
  await page.fill('#se-start', '06:00');
  await page.fill('#se-end', '06:40');
  await page.click('.modal-foot .btn-primary');
  await page.waitForSelector('.toast');
  await page.waitForSelector('.sess >> text=06:00–06:40');
});
await step('mark a session completed', async () => {
  await page.locator('.week-grid button.sess').nth(1).click();
  await page.click('.modal-foot >> text=Отметить выполненным');
  await page.waitForSelector('.sess.done');
});
await step('my week: presets, per-day windows, activities, live preview, save', async () => {
  await page.click('.page-actions >> text=Моя неделя');
  await page.waitForSelector('.modal .week-editor');
  await page.click('.modal >> text=1 смена');
  // Tuesday: free 15:30–21:00 and max 120 min
  const tue = page.locator('.modal .day-row').nth(1);
  await tue.locator('.win input').nth(0).fill('15:30');
  await tue.locator('.day-limit input').fill('120');
  // add grappling Mon/Wed/Fri 17:00–18:30
  await page.click('.modal >> text=Добавить занятие');
  await page.fill('#act-name', 'Грэпплинг');
  await page.fill('#act-s', '17:00');
  await page.fill('#act-e', '18:30');
  await page.click('.modal .act-form >> text=Готово');
  // add gym (Качалка) Mon/Wed/Fri 19:00–20:00
  await page.click('.modal >> text=Добавить занятие');
  await page.click('.modal .act-form .kind-chips >> text=Спортзал');
  await page.fill('#act-name', 'Качалка');
  await page.fill('#act-s', '19:00');
  await page.fill('#act-e', '20:00');
  await page.click('.modal .act-form >> text=Готово');
  // English Tue/Thu/Sat
  await page.click('.modal >> text=Добавить занятие');
  await page.click('.modal .act-form .kind-chips >> text=Репетитор / курсы');
  await page.fill('#act-name', 'Доп. английский');
  for (const d of ['Пн', 'Ср', 'Пт']) await page.click(`.modal .act-form .day-chips >> text=${d}`);
  for (const d of ['Вт', 'Чт', 'Сб']) await page.click(`.modal .act-form .day-chips >> text=${d}`);
  await page.fill('#act-s', '16:00');
  await page.fill('#act-e', '17:30');
  await page.click('.modal .act-form >> text=Готово');
  await page.waitForSelector('.modal .act >> text=Доп. английский');
  await page.waitForSelector('.modal .wp-act');
  await shot(page, '13-my-week', true);
  await page.click('.modal >> text=Сохранить мою неделю');
  await page.waitForSelector('.modal', { state: 'detached' });
  await page.waitForSelector('.week-grid .sess-busy >> text=Грэпплинг');
  await page.waitForTimeout(400);
  await shot(page, '13b-planner-with-activities', true);
});
await step('12. smart priorities', async () => {
  await page.click('.sidebar a[href="/priorities"]');
  await page.waitForSelector('.prio-card');
  await shot(page, '14-priorities', true);
  const card = page.locator('.prio-low .prio-card').first();
  const title = await card.locator('h3').textContent();
  await card.locator('select').selectOption('high');
  await page.waitForSelector(`.prio-high .prio-card:has-text("${title}") >> text=Вручную`);
});
await step('13–14. AI assistant: send a message, streaming + markdown/math/code rendering', async () => {
  await page.click('.sidebar a[href="/assistant"]');
  await page.waitForSelector('.chat-welcome');
  await shot(page, '15-assistant-empty');
  await page.click('.mode-chip >> text=Объяснить тему');
  await page.selectOption('.mode-subject select', 'geometry');
  await page.fill('.composer textarea', 'Объясни теорему Пифагора');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.msg.assistant .katex');
  await page.waitForSelector('.msg.assistant pre.code');
  await page.waitForSelector('.conv.active');
  await page.waitForSelector('.followups');
  await shot(page, '16-assistant-chat');
});
await step('16. upload a file and send it', async () => {
  const f = path.join(dataDir, 'notes.txt');
  fs.writeFileSync(f, 'Фотосинтез — процесс образования органических веществ на свету.');
  await page.setInputFiles('input[type=file]', f);
  await page.waitForSelector('.pfile >> text=Извлечено символов');
  await shot(page, '17-assistant-upload');
  await page.fill('.composer textarea', 'Кратко перескажи файл');
  await page.click('.send');
  await page.waitForSelector('.msg.user .file-chip >> text=notes.txt');
  await page.waitForFunction(() => document.querySelectorAll('.msg.assistant').length >= 2);
});
await step('copy / retry / rename / search / delete conversation', async () => {
  await page.locator('.msg-actions >> text=Повторить').last().click();
  await page.waitForFunction(() => !document.querySelector('.typing'));
  await page.locator('.conv.active .conv-more').click();
  await page.click('.conv-menu >> text=Переименовать');
  await page.fill('#confirm-input', 'Пифагор');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.conv >> text=Пифагор');
  await page.fill('.chat-list input', 'Пифагор');
  await page.waitForFunction(() => document.querySelectorAll('.conv').length === 1);
  await page.fill('.chat-list input', '');
});
await step('17. change language to English (persists after refresh)', async () => {
  await page.click('.topbar .segmented >> text=EN');
  await page.waitForSelector('.sidebar >> text=Smart Priorities');
  await page.reload();
  await page.waitForSelector('.sidebar >> text=Smart Priorities');
  await page.goto(BASE + '/');
  await page.waitForSelector('text=Subject overview');
  await shot(page, '18-dashboard-en', true);
  await page.goto(BASE + '/tasks');
  await page.waitForSelector('.task-item');
  await shot(page, '19-tasks-en');
});
await step('AI settings: connection test', async () => {
  await page.goto(BASE + '/settings');
  await page.click('text=Check connection');
  await page.waitForSelector('.test-ok');
  await page.click('text=How to get a free key');
  await page.waitForSelector('.ai-help');
  await shot(page, '19b-ai-card-en');
});
await step('light theme', async () => {
  await page.goto(BASE + '/settings');
  await page.click('.segmented >> text=Light');
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
  await shot(page, '20-settings-light', true);
  await page.goto(BASE + '/');
  await page.waitForSelector('.stats');
  await shot(page, '21-dashboard-light');
  await page.goto(BASE + '/settings');
  await page.click('.segmented >> text=Dark');
  await page.click('.topbar .segmented >> text=RU');
});
await step('18–19. refresh, logout, login again → data and chat history persist', async () => {
  await page.reload();
  await page.click('.avatar-btn');
  await page.click('.menu-pop >> text=Выйти');
  await page.waitForURL('**/login');
  await page.fill('#a-email', 'aigerim@test.kz');
  await page.fill('#a-pass', 'study2026');
  await page.click('button[type=submit]');
  await page.waitForURL(BASE + '/');
  await page.goto(BASE + '/tasks');
  await page.waitForSelector('text=Контрольная: законы Ньютона (глава 2)');
  await page.goto(BASE + '/assistant');
  await page.click('.conv >> text=Пифагор');
  await page.waitForSelector('.msg.user >> text=Объясни теорему Пифагора');
});
await step('notifications dropdown', async () => {
  await page.goto(BASE + '/');
  await page.click('button[aria-label="Уведомления"]');
  await page.waitForSelector('.notif-pop');
  await shot(page, '22-notifications');
  await page.keyboard.press('Escape');
});

// ---------- mobile ----------
const m = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const mp = await m.newPage();
watch(mp);
await step('20. mobile layout', async () => {
  await mp.goto(BASE + '/login');
  await shot(mp, '30-m-login');
  await mp.fill('#a-email', 'aigerim@test.kz');
  await mp.fill('#a-pass', 'study2026');
  await mp.click('button[type=submit]');
  await mp.waitForSelector('.bottom-nav');
  await mp.waitForSelector('.stats');
  await shot(mp, '31-m-dashboard', true);
  await mp.click('.bottom-nav >> text=Задачи');
  await mp.waitForSelector('.task-item');
  await shot(mp, '32-m-tasks');
  await mp.click('.page-actions .btn-primary');
  await mp.waitForSelector('.modal');
  await shot(mp, '33-m-task-form');
  await mp.click('.modal-foot >> text=Отмена');
  await mp.click('.bottom-nav >> text=План');
  await mp.waitForSelector('.day-view');
  await shot(mp, '34-m-planner', true);
  await mp.click('.bottom-nav >> text=Приоритеты');
  await mp.waitForSelector('.prio-card');
  await shot(mp, '35-m-priorities');
  await mp.click('.bottom-nav >> text=AI');
  await mp.waitForSelector('.composer');
  await shot(mp, '36-m-assistant');
  await mp.click('.chat-list-toggle');
  await mp.waitForSelector('.chat-list.open');
  await shot(mp, '37-m-chat-list');
  const overflow = await mp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  if (overflow) throw new Error('horizontal overflow on mobile');
});
await step('tablet layout', async () => {
  const tctx = await browser.newContext({ viewport: { width: 820, height: 1180 } });
  const tp = await tctx.newPage();
  watch(tp);
  await tp.goto(BASE + '/login');
  await tp.fill('#a-email', 'aigerim@test.kz');
  await tp.fill('#a-pass', 'study2026');
  await tp.click('button[type=submit]');
  await tp.waitForSelector('.stats');
  await shot(tp, '40-tablet-dashboard');
  await tp.goto(BASE + '/planner');
  await tp.waitForSelector('.sess');
  await shot(tp, '41-tablet-planner');
  for (const p of ['/', '/tasks', '/planner', '/priorities', '/assistant', '/settings']) {
    await tp.goto(BASE + p);
    await tp.waitForTimeout(250);
    if (await tp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)) throw new Error('overflow on ' + p);
  }
});

console.log('\nconsole errors:', errors.length ? errors : 'none');
await browser.close();
srv.kill();
mock.close();
const failed = steps.filter((s) => s[0] === '✗').length;
console.log(`${steps.length - failed} passed, ${failed} failed`);
process.exit(failed || errors.length ? 1 : 0);

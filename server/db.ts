import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = path.resolve(process.env.DATA_DIR || 'data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const DB_FILE = process.env.DATABASE_FILE || path.join(DATA_DIR, 'app.db');
export const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

/**
 * Versioned migrations. Each entry runs once, in order, inside a transaction.
 * Never edit an existing migration — append a new one.
 */
const migrations: (string | (() => void))[] = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    grade INTEGER,
    language TEXT NOT NULL DEFAULT 'ru',
    theme TEXT NOT NULL DEFAULT 'dark',
    avatar TEXT,
    timezone TEXT NOT NULL DEFAULT 'Asia/Almaty',
    study_days TEXT NOT NULL DEFAULT '[1,2,3,4,5,6]',
    study_start TEXT NOT NULL DEFAULT '16:00',
    study_end TEXT NOT NULL DEFAULT '20:00',
    day_limits TEXT NOT NULL DEFAULT '{}',
    session_minutes INTEGER NOT NULL DEFAULT 45,
    break_minutes INTEGER NOT NULL DEFAULT 10,
    blocked_dates TEXT NOT NULL DEFAULT '[]',
    plan_generated_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    subject TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    deadline TEXT NOT NULL,
    duration_minutes INTEGER NOT NULL,
    difficulty TEXT NOT NULL,
    priority TEXT NOT NULL,
    task_type TEXT NOT NULL,
    smart_override TEXT,
    completed INTEGER NOT NULL DEFAULT 0,
    completed_at TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX idx_tasks_user ON tasks(user_id);
  CREATE TABLE plan_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    task_id INTEGER REFERENCES tasks(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    start TEXT NOT NULL,
    end TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'study',
    session_type TEXT NOT NULL DEFAULT 'practice',
    subject TEXT,
    title TEXT,
    completed INTEGER NOT NULL DEFAULT 0,
    completed_at TEXT,
    is_manual INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_plan_user_date ON plan_sessions(user_id, date);
  CREATE TABLE conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    attachments TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_messages_conv ON messages(conversation_id);
  CREATE TABLE files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    storage_name TEXT NOT NULL,
    extracted_text TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
  // v2 — "My week": per-day free windows, recurring/one-off activities, vacations
  () => {
    db.exec(`
      ALTER TABLE users ADD COLUMN week_schedule TEXT;
      ALTER TABLE users ADD COLUMN travel_minutes INTEGER NOT NULL DEFAULT 15;
      ALTER TABLE users ADD COLUMN vacations TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE users ADD COLUMN holiday_windows TEXT NOT NULL DEFAULT '[{"start":"11:00","end":"19:00"}]';
      ALTER TABLE users ADD COLUMN schedule_set INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE activities (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'other',
        days TEXT NOT NULL DEFAULT '[]',
        date TEXT,
        start TEXT NOT NULL,
        end TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX idx_activities_user ON activities(user_id);
    `);
    // carry the old single window over into the new per-day structure
    const users = db.prepare('SELECT id, study_days, study_start, study_end, day_limits FROM users').all() as any[];
    for (const u of users) {
      const days: number[] = JSON.parse(u.study_days || '[]');
      const limits: Record<string, number> = JSON.parse(u.day_limits || '{}');
      const week: Record<string, unknown> = {};
      for (let d = 0; d < 7; d++) {
        week[d] = { on: days.includes(d), windows: [{ start: u.study_start, end: u.study_end }], limit: limits[d] ?? null };
      }
      db.prepare('UPDATE users SET week_schedule = ? WHERE id = ?').run(JSON.stringify(week), u.id);
    }
  },
  // v3 — focus sessions (Pomodoro timer log)
  `
  CREATE TABLE focus_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
    subject TEXT,
    title TEXT,
    minutes INTEGER NOT NULL,
    date TEXT NOT NULL,
    ended_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_focus_user_date ON focus_sessions(user_id, date);
  `,
  // v4 — checklist steps inside a task (written by hand or by the AI)
  `
  CREATE TABLE task_steps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_steps_task ON task_steps(task_id, position);
  `,
];

function migrate() {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  const row = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number | null };
  const current = row?.v ?? 0;
  for (let i = current; i < migrations.length; i++) {
    db.exec('BEGIN');
    try {
      const m = migrations[i];
      if (typeof m === 'string') db.exec(m); else m();
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(i + 1, new Date().toISOString());
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
}
migrate();

export function tx<T>(fn: () => T): T {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

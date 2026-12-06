import { useSyncExternalStore } from 'react';

/** Pomodoro timer state. Lives in localStorage so it keeps running across pages, reloads and tabs. */
export type FocusMode = 'work' | 'break';
export interface FocusState {
  mode: FocusMode;
  workMin: number;
  breakMin: number;
  taskId: number | null;
  /** epoch ms when the current period ends; null when not running */
  endsAt: number | null;
  /** seconds left while paused or before start */
  leftSec: number;
  /** epoch ms when the current work period was first started (for "finish early") */
  startedAt: number | null;
  /** unique id of the current period, guards against logging it twice */
  periodId: string;
}

const KEY = 'aso.focus';
const DEFAULT: FocusState = { mode: 'work', workMin: 25, breakMin: 5, taskId: null, endsAt: null, leftSec: 25 * 60, startedAt: null, periodId: newId() };

function newId() { return Math.random().toString(36).slice(2); }

let state: FocusState = load();
const subs = new Set<() => void>();

function load(): FocusState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULT, ...JSON.parse(raw) };
  } catch { /* ignore */ }
  return { ...DEFAULT };
}
function save(next: FocusState) {
  state = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* ignore */ }
  subs.forEach((fn) => fn());
}
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => { if (e.key === KEY) { state = load(); subs.forEach((fn) => fn()); } });
}

export const focusStore = {
  get: () => state,
  subscribe(fn: () => void) { subs.add(fn); return () => { subs.delete(fn); }; },
  isRunning: () => state.endsAt !== null,
  /** seconds left right now */
  remaining(now = Date.now()) {
    return state.endsAt !== null ? Math.max(0, Math.ceil((state.endsAt - now) / 1000)) : state.leftSec;
  },
  start() {
    if (state.endsAt !== null) return;
    save({ ...state, endsAt: Date.now() + state.leftSec * 1000, startedAt: state.startedAt ?? Date.now() });
  },
  pause() {
    if (state.endsAt === null) return;
    save({ ...state, leftSec: focusStore.remaining(), endsAt: null });
  },
  reset() {
    save({ ...state, endsAt: null, leftSec: (state.mode === 'work' ? state.workMin : state.breakMin) * 60, startedAt: null, periodId: newId() });
  },
  setTask(taskId: number | null) { save({ ...state, taskId }); },
  setDurations(workMin: number, breakMin: number) {
    const running = state.endsAt !== null;
    const fresh = state.startedAt === null && !running;
    save({ ...state, workMin, breakMin, leftSec: fresh ? (state.mode === 'work' ? workMin : breakMin) * 60 : state.leftSec });
  },
  /** switch to the other mode, ready to start */
  switchTo(mode: FocusMode) {
    save({ ...state, mode, endsAt: null, leftSec: (mode === 'work' ? state.workMin : state.breakMin) * 60, startedAt: null, periodId: newId() });
  },
  /** minutes of the current work period done so far */
  elapsedWorkMin() {
    if (state.mode !== 'work') return 0;
    return Math.floor((state.workMin * 60 - focusStore.remaining()) / 60);
  },
};

export function useFocus() {
  return useSyncExternalStore(focusStore.subscribe, focusStore.get, focusStore.get);
}

const LOGGED_KEY = 'aso.focus.logged';
/** true the first time it is called for a period id (across tabs) */
export function claimPeriod(id: string) {
  try {
    const list: string[] = JSON.parse(localStorage.getItem(LOGGED_KEY) || '[]');
    if (list.includes(id)) return false;
    localStorage.setItem(LOGGED_KEY, JSON.stringify([...list, id].slice(-30)));
  } catch { /* ignore */ }
  return true;
}

export function beep() {
  try {
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    const ctx = new Ctx();
    [0, 0.35, 0.7].forEach((t) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.3);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + t);
      o.stop(ctx.currentTime + t + 0.32);
    });
    setTimeout(() => ctx.close(), 1500);
  } catch { /* no audio */ }
}

export function notify(title: string, body: string) {
  try {
    if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body, icon: '/favicon.svg' });
  } catch { /* ignore */ }
}
export function askNotifyPermission() {
  try {
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
  } catch { /* ignore */ }
}

export const fmtClock = (sec: number) => `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;

// Verifies every literal t('…') key exists in both dictionaries and that RU/EN have identical key sets.
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
const out = '/tmp/i18n-check.mjs';
await build({ stdin: { contents: "export {default as en} from './client/src/i18n/en.ts'; export {default as ru} from './client/src/i18n/ru.ts';", resolveDir: '.', loader: 'ts' }, bundle: true, format: 'esm', outfile: out, logLevel: 'silent' });
const { en, ru } = await import(out + '?' + Date.now());
const flat = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? flat(v, p + k + '.') : [p + k]));
const ek = new Set(flat(en)), rk = new Set(flat(ru));
let bad = 0;
for (const k of ek) if (!rk.has(k)) { console.log('missing in ru:', k); bad++; }
for (const k of rk) if (!ek.has(k)) { console.log('missing in en:', k); bad++; }
const files = [];
const walk = (d) => fs.readdirSync(d).forEach((f) => { const p = path.join(d, f); fs.statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) && files.push(p); });
walk('client/src');
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  for (const m of src.matchAll(/\bt\(\s*'([a-zA-Z0-9_.]+)'/g)) if (!ek.has(m[1])) { console.log(`${f}: unknown key ${m[1]}`); bad++; }
  for (const m of src.matchAll(/\bt\(\s*([a-z]+) \? '([a-zA-Z0-9_.]+)' : '([a-zA-Z0-9_.]+)'/g)) for (const k of [m[2], m[3]]) if (!ek.has(k)) { console.log(`${f}: unknown key ${k}`); bad++; }
  for (const m of src.matchAll(/\btl<[^>]+>\('([a-zA-Z0-9_.]+)'\)/g)) if (!flat(en).some((k) => k === m[1]) && !(m[1].split('.').reduce((o, k) => o?.[k], en))) { console.log(`${f}: unknown list ${m[1]}`); bad++; }
}
// dynamic families used with template keys
const fam = { subjects: ['algebra','geometry','physics','chemistry','english','biology','geography','cs','kz_history','world_history','russian','russian_lit','kazakh','other'],
  difficulty: ['easy','medium','hard'], priority: ['low','medium','high'], taskType: ['homework','test','exam','project','revision','other'],
  sessionType: ['homework','exam_prep','final_review','project','revision','study','break'],
  'priorities.actions': ['overdue','at_risk','review_today','split','start_hard','finish_soon','schedule'],
  'priorities.factors': ['deadline','overdue','workload','difficulty_easy','difficulty_medium','difficulty_hard','type_exam','type_test','type_project','type_homework','type_revision','type_other','importance_low','importance_medium','importance_high'],
  'dashboard.recs': ['overdue','test_soon','exam_soon','hard_soon','cluster','split_large','subject_backlog','generate_plan','plan_outdated','set_schedule','all_good'],
  'planner.warnings': ['not_enough_time','overdue_task','no_study_days','no_window'], 'planner.suggestions': ['increase_daily','add_days','widen_hours','reduce_or_extend'],
  'week.kind': ['section','club','tutor','gym','other'], 'assistant.mode': ['explain','solve','check','quiz','summary'], 'assistant.modeHint': ['explain','solve','check','quiz','summary'], 'assistant.modePh': ['explain','solve','check','quiz','summary'], 'ai.fix': ['AI_AUTH_FAILED','AI_NO_CREDITS','AI_REGION','AI_MODEL_NOT_FOUND','AI_RATE_LIMITED','AI_NOT_CONFIGURED','AI_NETWORK_ERROR','default'],
  nav: ['dashboard','tasks','planner','priorities','assistant','settings'], navShort: ['dashboard','tasks','planner','priorities','assistant'] };
for (const [f, ks] of Object.entries(fam)) for (const k of ks) if (!ek.has(`${f}.${k}`)) { console.log('missing family key', `${f}.${k}`); bad++; }
// every server error code should be translated
const server = fs.readdirSync('server').map((f) => fs.readFileSync('server/' + f, 'utf8')).join('\n');
const codes = new Set([...server.matchAll(/'([A-Z][A-Z_]{3,})'/g)].map((m) => m[1]).filter((c) => !['GET','POST','PATCH','DELETE','PUT','HEAD','BEGIN','COMMIT','ROLLBACK','SIGINT','SIGTERM','RIFF','WEBP','SAMEORIGIN','AI_API_KEY','ANTHROPIC_API_KEY','OPENAI_API_KEY','SAFETY','PROHIBITED_CONTENT'].includes(c)));
for (const c of codes) if (!ek.has('errors.' + c)) { console.log('untranslated server code:', c); bad++; }
console.log(bad ? `\n${bad} problem(s)` : `i18n OK — ${ek.size} keys in each language, ${codes.size} server codes translated`);
process.exit(bad ? 1 : 0);

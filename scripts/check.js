// Quick self-check: the 27 Nov workbook data must give the same balance as the Excel workbook did.
const L = require('../logic.js'); const fs = require('fs'); const path = require('path');
const seed = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'seed', 'seed.json'), 'utf8'));
const base = { ...seed, departments: L.DEFAULT_DEPARTMENTS, dept_access: L.DEFAULT_ACCESS };
const T = L.compute(L.indexState({ ...base, fixed: [] })).T;          // payables + receipts only = the workbook
const F = L.compute(L.indexState({ ...base, fixed: base.fixed.filter(f => !f.id.startsWith('loan-dfcc-')), settings: { ...seed.settings, fixed_horizon_days: 0 } })).T;   // the whole fixed payment list (Fixed_Payments_New.xlsx, LKR at 330), without DFCC
const D = L.compute(L.indexState({ ...base, settings: { ...seed.settings, fixed_horizon_days: 0 } })).T;   // + DFCC loan schedule (USD, 14th)
const W = L.compute(L.indexState({ ...base, fixed: base.fixed.filter(f => !f.id.startsWith('loan-dfcc-')), today: '2026-11-30' })).T;  // default: only fixed payments due in the next 30 days (to 30 Dec)
const WD = L.compute(L.indexState({ ...base, today: '2026-11-30' })).T;  // same, with DFCC
const ok = T.closing === 729000 && T.low === 279000 && T.lowDate === '2026-12-03' && Math.round(F.fix) === 326164 && Math.round(F.closing) === 402836 && F.lowDate === '2026-12-10' && W.fixCut === '2026-12-30' && Math.round(W.fix) === 23273 && Math.round(W.closing) === 705727 && Math.round(D.fix) === 879071 && Math.round(D.closing) === -150071 && Math.round(WD.closing) === 556157 && WD.lowDate === '2026-12-14';
console.log(ok ? 'OK' : 'MISMATCH', 'workbook: closing', T.closing, 'lowest', T.low, 'on', T.lowDate, '| with fixed payments', Math.round(F.fix), ': closing', Math.round(F.closing), 'lowest', Math.round(F.low), 'on', F.lowDate, '| next 30 days from 30 Nov: fixed', Math.round(W.fix), 'to', W.fixCut, ', closing', Math.round(W.closing), '| with DFCC: whole period closing', Math.round(D.closing), ', next 30 days closing', Math.round(WD.closing), 'lowest', Math.round(WD.low), 'on', WD.lowDate);
process.exit(ok ? 0 : 1);

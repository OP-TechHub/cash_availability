/* Oceanpick Cash Availability — shared logic (browser: window.CALogic, Node: require).
   Pure functions only: dates, money, permissions, the daily cash balance, workbook import.
   The same rules are enforced server-side by supabase/schema.sql (app_level / app_can / app_can_plan). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CALogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------- catalogue ----------
  const PAGES = [
    { id: 'dashboard', name: 'Cash available', desc: 'Daily cash balance after receipts, fixed and supplier payments' },
    { id: 'fixed', name: 'Fixed payments', desc: 'Step 1 — Finance picks loan repayments, salaries and other fixed payments' },
    { id: 'receipts', name: 'Expected receipts', desc: 'Step 2 — Commercial keeps expected receipts up to date' },
    { id: 'suppliers', name: 'Supplier payments', desc: 'Step 3 — each department plans payments on its 13-week lines' },
    { id: 'apfixed', name: 'Suppliers paid as fixed', desc: 'Suppliers in the payables list that are paid through Fixed payments — kept off Supplier payments so they are not allocated twice', derived: true },
    { id: 'payables', name: 'Payables data', desc: 'Upload the Payables by 13-week line workbook' },
    { id: 'activity', name: 'Activity', desc: 'Who changed what, and when' },
    { id: 'admin', name: 'Users & access', desc: 'Users, departments and what each can see and do' }
  ];
  const ACTIONS = [
    { id: 'fixed_confirm', page: 'fixed', name: 'Confirm / reopen fixed payments', desc: 'Close step 1 so departments can plan supplier payments' },
    { id: 'all_lines', page: 'suppliers', name: 'Plan payments on every 13-week line', desc: 'Without it, a user plans only the lines of their own department' },
    { id: 'add_payee', page: 'suppliers', name: 'Add a payee not in the payables list', desc: 'Advances and payments with no ageing record' },
    { id: 'period', page: 'dashboard', name: 'Set period, opening balance and FX rate', desc: 'Changes the cash balance for everyone' },
    { id: 'import_payables', page: 'payables', name: 'Upload payables workbook', desc: 'Replaces outstanding balances and ageing' },
    { id: 'export_excel', page: 'dashboard', name: 'Download the Excel workbook', desc: 'Workbook in the Payables by 13-week line layout' }
  ];
  const LEVELS = ['hidden', 'view', 'edit'];
  const GUEST = '_guest';
  const DEFAULT_DEPARTMENTS = [
    { id: 'finance', name: 'Finance', sort: 1 },
    { id: 'commercial', name: 'Commercial', sort: 2 },
    { id: 'supply_chain', name: 'Supply chain', sort: 3 },
    { id: 'qc', name: 'QC', sort: 4 },
    { id: 'management', name: 'Management', sort: 5 }
  ];
  const DEFAULT_ACCESS = [
    { id: 'finance', pages: { dashboard: 'edit', fixed: 'edit', receipts: 'edit', suppliers: 'edit', payables: 'edit', activity: 'view' },
      actions: { fixed_confirm: true, all_lines: true, add_payee: true, period: true, import_payables: true, export_excel: true } },
    { id: 'commercial', pages: { dashboard: 'view', fixed: 'view', receipts: 'edit', suppliers: 'edit', payables: 'hidden', activity: 'hidden' },
      actions: { add_payee: true, export_excel: true } },
    { id: 'supply_chain', pages: { dashboard: 'view', fixed: 'view', receipts: 'view', suppliers: 'edit', payables: 'hidden', activity: 'hidden' },
      actions: { add_payee: true, export_excel: true } },
    { id: 'qc', pages: { dashboard: 'view', fixed: 'view', receipts: 'view', suppliers: 'edit', payables: 'hidden', activity: 'hidden' },
      actions: { add_payee: true, export_excel: true } },
    { id: 'management', pages: { dashboard: 'view', fixed: 'view', receipts: 'view', suppliers: 'view', payables: 'view', activity: 'view' },
      actions: { export_excel: true } },
    { id: GUEST, pages: { dashboard: 'view' }, actions: {} }
  ];
  const NEW_DEPT_ACCESS = { pages: { dashboard: 'view', fixed: 'view', receipts: 'view', suppliers: 'edit', payables: 'hidden', activity: 'hidden' }, actions: { add_payee: true, export_excel: true } };
  const FIXED_CATEGORIES = ['Loan repayments', 'Salaries', 'Statutory (EPF, ETF, PAYE, WHT, VAT, SSCL, SD)', 'Amana Takaful', 'Customs duty', 'Rent & utilities', 'Other fixed'];
  const CONFIDENCE = ['Confirmed', 'Likely', 'Possible'];
  const CURRENCIES = ['USD', 'LKR'];

  // Columns each table holds (Supabase columns = these; updated_by / updated_at are set by the server there).
  const SCHEMA = {
    settings: ['id', 'company', 'period_start', 'period_end', 'opening_balance', 'opening_as_at', 'opening_note', 'fx_lkr', 'pay_lag_days', 'fixed_confirmed', 'fixed_confirmed_by', 'fixed_confirmed_at', 'require_fixed_first', 'payables_as_at', 'payables_note', 'extra_pay_dates', 'fixed_horizon_days'],
    departments: ['id', 'name', 'sort'],
    lines: ['id', 'name', 'department_id', 'sort'],
    dept_access: ['id', 'pages', 'actions'],
    app_users: ['id', 'email', 'name', 'department_id', 'role', 'active', 'pages', 'actions', 'claude_id'],
    suppliers: ['id', 'name', 'line_id', 'category', 'department_id', 'critical_rank', 'currencies', 'usd_incl', 'usd_only', 'eur_usd', 'gbp_usd', 'lkr', 'total_usd', 'avg_monthly_usd', 'age1', 'age2', 'age3', 'age4', 'age5', 'sort', 'manual', 'active'],
    payments: ['id', 'supplier_id', 'pay_date', 'amount_usd', 'note'],
    receipts: ['id', 'rdate', 'source', 'description', 'currency', 'amount', 'confidence', 'included'],
    fixed: ['id', 'fdate', 'category', 'description', 'currency', 'amount', 'note', 'master_id'],
    fixed_master: ['id', 'category', 'description', 'currency', 'amount', 'due_day', 'frequency', 'active', 'sort', 'note', 'supplier_id'],
    audit: ['id', 'at', 'user_id', 'user_name', 'tbl', 'op', 'row_id', 'detail']
  };
  const AGE_BANDS = ['1–30 d', '31–61 d', '62–92 d', '93–122 d', 'Over 122 d'];

  // ---------- dates ----------
  const isISO = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
  function toDate(iso) { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); }
  function fromDate(dt) { return dt.toISOString().slice(0, 10); }
  function localToday() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  // Fixed payments are counted only when due within the next N days (settings.fixed_horizon_days, default 30; 0 = the whole period).
  // "Next N days" = the N days after today, or after the day before the period starts when the period is still ahead.
  function fixedCutoff(st, today) {
    const raw = st && st.fixed_horizon_days; const days = raw === null || raw === undefined || raw === '' ? 30 : Math.round(+raw);
    if (!(days > 0)) return null; const t = isISO(today) ? today : localToday();
    const base = st && isISO(st.period_start) && addDays(st.period_start, -1) > t ? addDays(st.period_start, -1) : t;
    return { days, from: addDays(base, 1), cut: addDays(base, days) };
  }
  function addDays(iso, n) { const d = toDate(iso); d.setUTCDate(d.getUTCDate() + n); return fromDate(d); }
  function daysBetween(a, b) { return Math.round((toDate(b) - toDate(a)) / 86400000); }
  function rangeDays(a, b) { const out = []; if (!isISO(a) || !isISO(b) || a > b) return out; let d = a; while (d <= b && out.length < 800) { out.push(d); d = addDays(d, 1); } return out; }
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function fmtDate(iso, withYear) { if (!isISO(iso)) return '—'; const d = toDate(iso); return d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + (withYear ? ' ' + d.getUTCFullYear() : ''); }
  function dow(iso) { return DOW[toDate(iso).getUTCDay()]; }
  function monthsInRange(a, b) { const out = []; if (!isISO(a) || !isISO(b)) return out; let y = +a.slice(0, 4), m = +a.slice(5, 7); const ey = +b.slice(0, 4), em = +b.slice(5, 7); while ((y < ey || (y === ey && m <= em)) && out.length < 36) { out.push({ y, m, key: y + '-' + String(m).padStart(2, '0'), label: MON[m - 1] + ' ' + y }); m++; if (m > 12) { m = 1; y++; } } return out; }
  function dayInMonth(y, m, day) { const last = new Date(Date.UTC(y, m, 0)).getUTCDate(); const dd = day === 'last' ? last : Math.min(Math.max(1, +day || 1), last); return y + '-' + String(m).padStart(2, '0') + '-' + String(dd).padStart(2, '0'); }
  function excelSerialToISO(n) { if (typeof n !== 'number' || n < 20000 || n > 80000) return null; const ms = Math.round((n - 25569) * 86400000); return fromDate(new Date(ms)); }

  // ---------- money ----------
  const r2 = n => Math.round((+n || 0) * 100) / 100;
  function usdOf(amount, currency, settings) { const a = +amount || 0; if (!a) return 0; if (currency === 'LKR') { const fx = +(settings && settings.fx_lkr) || 0; return fx ? a / fx : 0; } return a; }
  function fmt(n, dp) { if (n == null || n === '' || isNaN(+n)) return '—'; const v = +n; const s = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: dp || 0, maximumFractionDigits: dp || 0 }); return (v < 0 && Math.abs(v) >= (dp ? 0.005 : 0.5) ? '−' : '') + s; }
  function parseNum(s) { if (s == null) return null; if (typeof s === 'number') return isFinite(s) ? s : null; const t = String(s).replace(/[,\s]/g, '').replace(/^\((.*)\)$/, '-$1').replace('−', '-'); if (t === '' || t === '-') return null; const k = /k$/i.test(t) ? 1000 : /m$/i.test(t) ? 1e6 : 1; const v = parseFloat(t.replace(/[km]$/i, '')); return isFinite(v) ? v * k : null; }

  // ---------- permissions ----------
  // ctx = { user: app user row or null, owner: bool (artifact owner, always admin), access: {deptId: row} }
  function isAdmin(ctx) { return !!(ctx && (ctx.owner || (ctx.user && ctx.user.active !== false && ctx.user.role === 'admin'))); }
  function deptOf(ctx) { const u = ctx && ctx.user; return u && u.active !== false && u.department_id ? u.department_id : GUEST; }
  function level(ctx, page) {
    if (isAdmin(ctx)) return 'edit';
    if (page === 'admin') return 'hidden';
    if (page === 'apfixed') { const a = level(ctx, 'fixed'), b = level(ctx, 'suppliers'); return a === 'edit' ? 'edit' : a === 'view' || b !== 'hidden' ? 'view' : 'hidden'; }
    const u = ctx && ctx.user;
    if (u && u.active === false) return 'hidden';
    const own = u && u.pages && u.pages[page];
    if (own && LEVELS.includes(own)) return own;
    const row = ctx && ctx.access && ctx.access[deptOf(ctx)];
    const l = row && row.pages && row.pages[page];
    return LEVELS.includes(l) ? l : 'hidden';
  }
  const canView = (ctx, page) => level(ctx, page) !== 'hidden';
  const canEdit = (ctx, page) => level(ctx, page) === 'edit';
  function can(ctx, action) {
    if (isAdmin(ctx)) return true;
    const u = ctx && ctx.user;
    if (u && u.active === false) return false;
    if (u && u.actions && typeof u.actions[action] === 'boolean') return u.actions[action];
    const row = ctx && ctx.access && ctx.access[deptOf(ctx)];
    return !!(row && row.actions && row.actions[action] === true);
  }
  function supplierDept(s, lineMap) { if (!s) return null; if (s.department_id) return s.department_id; const l = lineMap && lineMap[s.line_id]; return (l && l.department_id) || null; }
  const fixedLock = st => !!(st && st.require_fixed_first !== false && !st.fixed_confirmed);
  // why a supplier's payments can't be changed, or '' when they can
  // suppliers paid through Fixed payments: a recurring fixed payment (active) is linked to them (fixed_master.supplier_id)
  function fixedPaid(S) {
    const m = {}; (S.fixed_master || []).forEach(x => { if (x.active === false || !x.supplier_id) return; if (S.supMap && !S.supMap[x.supplier_id]) return; (m[x.supplier_id] || (m[x.supplier_id] = [])).push(x); });
    return m;
  }
  function planBlock(ctx, s, S) {
    if (s && (S.fixed_master || []).some(x => x.active !== false && x.supplier_id === s.id)) return 'paid through Fixed payments';
    if (isAdmin(ctx)) return '';
    if (!canEdit(ctx, 'suppliers')) return 'view only';
    if (fixedLock(S.settings)) return 'waiting for Finance to confirm the fixed payments';
    if (can(ctx, 'all_lines')) return '';
    const d = supplierDept(s, S.lineMap);
    return d && d === deptOf(ctx) ? '' : 'another department\'s line';
  }
  function fixedBlock(ctx, S) {
    if (isAdmin(ctx)) return '';
    if (!canEdit(ctx, 'fixed')) return 'view only';
    if (S.settings && S.settings.fixed_confirmed) return 'confirmed — ask Finance to reopen';
    return '';
  }

  // ---------- the cash balance ----------
  function indexState(S) {
    S.lineMap = {}; (S.lines || []).forEach(l => { S.lineMap[l.id] = l; });
    S.supMap = {}; (S.suppliers || []).forEach(s => { S.supMap[s.id] = s; });
    S.deptMap = {}; (S.departments || []).forEach(d => { S.deptMap[d.id] = d; });
    S.accessMap = {}; (S.dept_access || []).forEach(a => { S.accessMap[a.id] = a; });
    return S;
  }
  function payRounds(S) {
    const st = S.settings || {}; const lag = +st.pay_lag_days || 0; const m = new Map();
    const add = (date, kind, extra) => { if (!isISO(date)) return; if (!m.has(date)) m.set(date, { date, kinds: new Set(), receipts: [] }); const r = m.get(date); r.kinds.add(kind); if (extra) r.receipts.push(extra); };
    (S.receipts || []).filter(r => r.included !== false && isISO(r.rdate)).forEach(r => add(addDays(r.rdate, lag), 'receipt', r));
    (st.extra_pay_dates || []).forEach(d => add(d, 'extra'));
    (S.payments || []).forEach(p => add(p.pay_date, 'other'));
    const ps = projStart(st); const paid = new Set((S.payments || []).filter(p => +p.amount_usd).map(p => p.pay_date));
    return [...m.values()].filter(r => r.date >= ps || paid.has(r.date)).sort((a, b) => a.date < b.date ? -1 : 1).map(r => ({ date: r.date, kind: r.kinds.has('receipt') ? 'receipt' : r.kinds.has('extra') ? 'extra' : 'other', receipts: r.receipts, past: r.date < ps }));
  }
  // the projection starts the day after the bank balance date (or on the period start, whichever is later):
  // receipts and payments dated on or before the balance date are taken as already in the opening balance
  function projStart(st) { st = st || {}; const a = isISO(st.opening_as_at) ? addDays(st.opening_as_at, 1) : null; return a && a > st.period_start ? a : st.period_start; }
  function compute(S) {
    const st = S.settings || {}; const ps = projStart(st); const days = rangeDays(ps, st.period_end);
    const inP = d => isISO(d) && d >= ps && d <= st.period_end;
    const before = d => isISO(d) && d >= st.period_start && d < ps;   // in the period, on or before the balance date
    const recBy = {}, fixBy = {}, payBy = {}; const out = { recOut: [], fixOut: [], fixMissing: [], fixLater: [], payOut: [], recBefore: [], fixBefore: [], payBefore: [] };
    const FC = fixedCutoff(st, S.today);
    (S.receipts || []).forEach(r => { if (r.included === false) return; const u = usdOf(r.amount, r.currency, st); if (inP(r.rdate)) recBy[r.rdate] = (recBy[r.rdate] || 0) + u; else if (before(r.rdate)) out.recBefore.push({ ...r, usd: u }); else out.recOut.push({ ...r, usd: u }); });
    (S.fixed || []).forEach(f => { const u = usdOf(f.amount, f.currency, st); if (!(+f.amount)) { out.fixMissing.push(f); if (!isISO(f.fdate)) return; } if (inP(f.fdate)) { if (FC && f.fdate > FC.cut) { if (u) out.fixLater.push({ ...f, usd: u }); return; } fixBy[f.fdate] = (fixBy[f.fdate] || 0) + u; } else if (before(f.fdate)) { if (u) out.fixBefore.push({ ...f, usd: u }); } else if (u) out.fixOut.push({ ...f, usd: u }); });
    (S.payments || []).forEach(p => { const u = +p.amount_usd || 0; if (!u) return; if (inP(p.pay_date)) payBy[p.pay_date] = (payBy[p.pay_date] || 0) + u; else if (before(p.pay_date)) out.payBefore.push(p); else out.payOut.push(p); });
    const rows = []; let bal = +st.opening_balance || 0;
    days.forEach(d => { const o = bal, r = recBy[d] || 0, f = fixBy[d] || 0, p = payBy[d] || 0; bal = o + r - f - p; rows.push({ d, open: o, rec: r, fix: f, pay: p, tot: f + p, net: r - f - p, close: bal }); });
    // available to pay on a day = lowest closing balance from that day to the period end
    let run = Infinity; for (let i = rows.length - 1; i >= 0; i--) { run = Math.min(run, rows[i].close); rows[i].avail = run; }
    let low = null; rows.forEach(r => { if (low === null || r.close < low.close - 1e-9) low = r; });
    const T = { opening: +st.opening_balance || 0, rec: 0, fix: 0, pay: 0 }; rows.forEach(r => { T.rec += r.rec; T.fix += r.fix; T.pay += r.pay; });
    T.closing = rows.length ? rows[rows.length - 1].close : T.opening; T.low = low ? low.close : T.opening; T.lowDate = low ? low.d : null;
    T.fixCut = FC ? FC.cut : null; T.fixDays = FC ? FC.days : 0; T.fixLater = out.fixLater.reduce((a, f) => a + f.usd, 0);
    T.start = ps; T.asAt = isISO(st.opening_as_at) ? st.opening_as_at : null;
    T.negDays = rows.filter(r => r.close < -0.005).length; T.firstNeg = (rows.find(r => r.close < -0.005) || {}).d || null;
    const pre = rows.filter(r => r.rec > 0).map(r => ({ d: r.d, asAt: addDays(r.d, -1), before: r.open, rec: r.rec, after: r.open + r.rec }));
    const availOn = d => { if (!isISO(d) || d < ps) return null; const r = rows.find(x => x.d >= d); return r ? r.avail : null; };
    return { rows, T, pre, out, availOn, rowMap: Object.fromEntries(rows.map(r => [r.d, r])) };
  }

  // what makes up one day of the balance: receipts, fixed payments and supplier payments on that date
  // (counted = in the balance; receipts unticked and fixed payments beyond the window are listed but not counted)
  function dayItems(S, d, C) {
    const st = S.settings || {}; const FC = fixedCutoff(st, S.today); const inP = d >= projStart(st) && d <= st.period_end; const CC = C || compute(S);
    const receipts = (S.receipts || []).filter(r => r.rdate === d).map(r => ({ ...r, usd: usdOf(r.amount, r.currency, st), counted: inP && r.included !== false }));
    const fixed = (S.fixed || []).filter(f => f.fdate === d).map(f => ({ ...f, usd: usdOf(f.amount, f.currency, st), counted: inP && !(FC && d > FC.cut) }));
    const payments = (S.payments || []).filter(p => p.pay_date === d && +p.amount_usd).map(p => { const sp = (S.supMap || {})[p.supplier_id] || {}; return { ...p, usd: +p.amount_usd, name: sp.name || p.supplier_id, line_id: sp.line_id || null, dept: supplierDept(sp, S.lineMap) }; });
    const sumC = a => a.filter(x => x.counted !== false).reduce((t, x) => t + x.usd, 0);
    return { d, row: CC.rowMap[d] || null, cut: FC ? FC.cut : null, receipts, fixed, payments, tot: { rec: sumC(receipts), fix: sumC(fixed), pay: payments.reduce((t, x) => t + x.usd, 0) } };
  }
  const movementDays = C => C.rows.filter(r => r.rec > 0.004 || r.tot > 0.004).map(r => r.d);

  // the fixed payments counted in the balance between two dates (inclusive; clipped to the period and the
  // fixed-payment window), grouped by category, largest first — the breakdown behind a fixed-payments figure
  function fixedBreakdown(S, from, to) {
    const st = S.settings || {}; const FC = fixedCutoff(st, S.today);
    const ps = projStart(st); const lo = from && from > ps ? from : ps; let hi = to && to < st.period_end ? to : st.period_end; if (FC && FC.cut < hi) hi = FC.cut;
    const lines = (S.fixed || []).filter(f => isISO(f.fdate) && f.fdate >= lo && f.fdate <= hi && +f.amount).map(f => ({ ...f, usd: usdOf(f.amount, f.currency, st) })).filter(f => f.usd);
    const by = {}; lines.forEach(f => { const k = (f.category || '').trim() || 'Other'; if (!by[k]) by[k] = { category: k, lines: [], usd: 0 }; by[k].lines.push(f); by[k].usd += f.usd; });
    const cats = Object.values(by).sort((a, b) => b.usd - a.usd); cats.forEach(c => c.lines.sort((a, b) => b.usd - a.usd || (a.fdate < b.fdate ? -1 : 1)));
    return { from: lo, to: hi, lines, cats, total: lines.reduce((t, f) => t + f.usd, 0), cut: FC ? FC.cut : null, window: !!FC && FC.cut <= hi };
  }
  function supplierSummary(S) {
    const planned = {}, plannedIn = {}; const st = S.settings || {};
    (S.payments || []).forEach(p => { planned[p.supplier_id] = (planned[p.supplier_id] || 0) + (+p.amount_usd || 0); if (isISO(p.pay_date) && p.pay_date >= st.period_start && p.pay_date <= st.period_end) plannedIn[p.supplier_id] = (plannedIn[p.supplier_id] || 0) + (+p.amount_usd || 0); });
    const byLine = {}, byDept = {};
    (S.suppliers || []).forEach(s => {
      const dep = supplierDept(s, S.lineMap) || '—'; const pl = planned[s.id] || 0;
      const L = byLine[s.line_id] || (byLine[s.line_id] = { line_id: s.line_id, n: 0, out: 0, pl: 0, crit: 0 });
      const D = byDept[dep] || (byDept[dep] = { dept: dep, n: 0, out: 0, pl: 0 });
      [L, D].forEach(x => { x.out += +s.total_usd || 0; x.pl += pl; if ((+s.total_usd || 0) > 0 || pl) x.n++; }); if (s.critical_rank) L.crit++;
    });
    return { planned, plannedIn, byLine, byDept };
  }

  // ---------- Payables workbook import (SheetJS workbook) ----------
  const norm = s => String(s == null ? '' : s).toLowerCase().replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
  const slug = s => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  function sheetRows(XLSX, ws) { return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true }); }
  function findCol(hdr, names, from) { for (let c = from || 0; c < hdr.length; c++) { const h = norm(hdr[c]); if (names.some(n => h === n)) return c; } for (let c = from || 0; c < hdr.length; c++) { const h = norm(hdr[c]); if (h && names.some(n => h.startsWith(n))) return c; } return -1; }
  function parsePayables(XLSX, wb, fileName) {
    const res = { suppliers: [], lines: [], payments: [], receipts: [], fixed: [], warnings: [], period: null, opening: null, payables_as_at: null, sheet: null };
    const deptIds = { 'supply chain': 'supply_chain', supplychain: 'supply_chain', commercial: 'commercial', finance: 'finance', management: 'management', qc: 'qc', 'quality control': 'qc' };
    const divId = name => { const k = norm(name); if (!k) return null; return deptIds[k] || slug(name).replace(/-/g, '_'); };
    const divNames = new Map(); const lineDivs = new Map();
    let rows = null, h = -1;
    for (const name of wb.SheetNames) { const rr = sheetRows(XLSX, wb.Sheets[name]); for (let i = 0; i < Math.min(15, rr.length); i++) { const t = (rr[i] || []).map(norm); if (t.includes('vendor no.') && t.includes('supplier')) { rows = rr; h = i; res.sheet = name; break; } } if (rows) break; }
    if (!rows) { res.warnings.push('No sheet with "Vendor No." and "Supplier" headings was found.'); return res; }
    const hdr = rows[h];
    const C = {
      div: findCol(hdr, ['division']), line: findCol(hdr, ['13-week line']), cat: findCol(hdr, ['category']), vno: findCol(hdr, ['vendor no.']), name: findCol(hdr, ['supplier']),
      rank: findCol(hdr, ['critical rank']), cur: findCol(hdr, ['currencies', 'currency']), usd_incl: findCol(hdr, ['usd (incl. other ccy, usd)', 'usd (incl']), usd_only: findCol(hdr, ['of which usd']),
      eur: findCol(hdr, ['euro in usd']), gbp: findCol(hdr, ['gbp in usd']), lkr: findCol(hdr, ['lkr (in lkr)', 'lkr']), total: findCol(hdr, ['total in usd']), avg: findCol(hdr, ['avg monthly purchases (usd eq.)', 'avg monthly purchases']),
      planned: findCol(hdr, ['planned payments total (usd eq.)', 'planned payments total']),
      a1: findCol(hdr, ['1-30 d (usd eq.)', '1-30 d']), a2: findCol(hdr, ['31-61 d (usd eq.)', '31-61 d']), a3: findCol(hdr, ['62-92 d (usd eq.)', '62-92 d']), a4: findCol(hdr, ['93-122 d (usd eq.)', '93-122 d']), a5: findCol(hdr, ['over 122 d (usd eq.)', 'over 122 d']),
      rdate: findCol(hdr, ['date']), ramt: findCol(hdr, ['amount (usd)'])
    };
    ['vno', 'name', 'line', 'total'].forEach(k => { if (C[k] < 0) res.warnings.push('Column not found: ' + k); });
    if (C.vno < 0 || C.name < 0) return res;
    const dateCols = []; const lo = Math.max(C.avg, C.total, C.name) + 1, hi = C.planned > 0 ? C.planned : hdr.length;
    for (let c = lo; c < hi; c++) { const iso = excelSerialToISO(hdr[c]); if (iso) dateCols.push({ c, iso }); }
    const n = v => { const x = parseNum(v); return x == null ? 0 : r2(x); };
    const lines = new Map(); let sort = 0;
    for (let i = h + 1; i < rows.length; i++) {
      const r = rows[i] || []; const vno = r[C.vno] == null ? '' : String(r[C.vno]).trim();
      if (C.rdate >= 0 && C.ramt >= 0) { const d = excelSerialToISO(r[C.rdate]); const a = parseNum(r[C.ramt]); if (d && a) res.receipts.push({ id: 'r-' + d + '-' + res.receipts.length, rdate: d, source: 'Expected receipt', description: null, currency: 'USD', amount: a, confidence: 'Likely', included: true }); }
      if (!vno) continue;
      const lineName = C.line >= 0 && r[C.line] ? String(r[C.line]).trim() : 'Unassigned';
      const lid = slug(lineName) || 'unassigned';
      const divRaw = C.div >= 0 && r[C.div] != null ? String(r[C.div]).trim() : ''; const did = divId(divRaw);
      if (did && !divNames.has(did)) divNames.set(did, divRaw);
      if (!lines.has(lid)) lines.set(lid, { id: lid, name: lineName, department_id: null, sort: lines.size + 1 });
      if (did) { const m = lineDivs.get(lid) || new Map(); m.set(did, (m.get(did) || 0) + 1); lineDivs.set(lid, m); }
      const rank = parseNum(C.rank >= 0 ? r[C.rank] : null);
      res.suppliers.push({ id: vno, name: String(r[C.name] || vno).trim(), line_id: lid, category: C.cat >= 0 ? r[C.cat] : null, department_id: did, critical_rank: rank ? Math.round(rank) : null,
        currencies: C.cur >= 0 ? r[C.cur] : null, usd_incl: n(r[C.usd_incl]), usd_only: n(r[C.usd_only]), eur_usd: n(r[C.eur]), gbp_usd: n(r[C.gbp]), lkr: n(r[C.lkr]), total_usd: n(r[C.total]), avg_monthly_usd: n(r[C.avg]),
        age1: n(r[C.a1]), age2: n(r[C.a2]), age3: n(r[C.a3]), age4: n(r[C.a4]), age5: n(r[C.a5]), sort: ++sort, manual: false, active: true });
      dateCols.forEach(({ c, iso }) => { const a = parseNum(r[c]); if (a) res.payments.push({ id: vno + '|' + iso, supplier_id: vno, pay_date: iso, amount_usd: r2(a), note: null }); });
    }
    // a line's default division (for suppliers with none, e.g. added payees) = the division most of its suppliers have
    res.lines = [...lines.values()].map(l => { const m = lineDivs.get(l.id); let best = null, n = -1; if (m) m.forEach((c, d) => { if (c > n) { best = d; n = c; } }); return { ...l, department_id: best || 'finance' }; });
    res.departments = [...divNames.entries()].map(([id, name]) => ({ id, name: deptIds[norm(name)] ? null : name })).map(d => ({ id: d.id, name: d.name || (DEFAULT_DEPARTMENTS.find(x => x.id === d.id) || {}).name || d.id }));
    res.hasDivision = C.div >= 0;
    // Fixed Payments sheet
    for (const name of wb.SheetNames) {
      const rr = sheetRows(XLSX, wb.Sheets[name]);
      for (let i = 0; i < Math.min(15, rr.length); i++) {
        const t = (rr[i] || []).map(norm); const cd = t.indexOf('date'), cc = t.indexOf('category'), cx = t.indexOf('description'), ca = t.findIndex(x => x.startsWith('amount'));
        if (name !== res.sheet && cd >= 0 && cc >= 0 && cx >= 0 && ca >= 0 && /fixed/i.test(name + ' ' + (rr[0] || []).join(' '))) {
          for (let j = i + 1; j < rr.length; j++) { const r = rr[j] || []; const lab = norm(r[cd]); if (lab === 'total') break; if (!r[cc] && !r[cx]) continue; const a = parseNum(r[ca]); res.fixed.push({ id: 'f-' + res.fixed.length + '-' + slug(r[cx] || r[cc]).slice(0, 30), fdate: excelSerialToISO(r[cd]), category: r[cc] || 'Other fixed', description: r[cx] || r[cc], currency: 'USD', amount: a, note: null, master_id: null }); }
          break;
        }
      }
      // Daily Cash Balance sheet: period and opening balance
      if (/daily cash/i.test(name)) { const ds = []; rr.forEach(r => { const d = excelSerialToISO((r || [])[0]); if (d) ds.push(d); }); if (ds.length) res.period = { start: ds.reduce((a, b) => a < b ? a : b), end: ds.reduce((a, b) => a > b ? a : b) }; const ob = rr[3] && parseNum(rr[3][2]); if (ob != null) res.opening = ob; }
    }
    // the Payment Planner's system report: "BC aged payables as of 27-Nov-2026 · … (LKR at 330) · … exported 11/30/2026, 3:09:52 PM by Accountant",
    // a "By 13-week line" summary with a "Total for payment planning" row and the LC suppliers left out
    const MONS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
    res.report = null; res.check = null;
    for (const name of wb.SheetNames) {
      const rr = sheetRows(XLSX, wb.Sheets[name]);
      for (let i = 0; i < Math.min(4, rr.length); i++) {
        const t = (rr[i] || []).filter(v => typeof v === 'string').join(' '); if (!t) continue;
        const a = t.match(/as of (\d{1,2})[- ]([A-Za-z]{3})[a-z]*[- ](\d{4})/i); const fx = t.match(/LKR at ([\d.,]+)/i); const ex = t.match(/exported ([^·]+?) by ([^·]+?)\s*$/i);
        if (a || fx || ex) { res.report = res.report || {}; if (a && MONS[a[2].toLowerCase()]) res.report.as_at = a[3] + '-' + String(MONS[a[2].toLowerCase()]).padStart(2, '0') + '-' + String(a[1]).padStart(2, '0'); if (fx) res.report.fx_lkr = parseNum(fx[1]); if (ex) { res.report.exported = ex[1].trim(); res.report.by = ex[2].trim(); } res.report.title = res.report.title || String((rr[0] || [])[0] || '').trim(); }
      }
      if (name === res.sheet) continue;
      for (let i = 0; i < Math.min(15, rr.length); i++) {
        const hh = (rr[i] || []).map(norm); const cl = hh.indexOf('13-week line'), cn = hh.indexOf('suppliers'), ct = hh.findIndex(x => x === 'total in usd');
        if (cl < 0 || ct < 0 || hh.includes('vendor no.')) continue;
        const ck = { lines: [], total: null, n: null, lc: null };
        for (let j = i + 1; j < rr.length; j++) {
          const r = rr[j] || []; const lab = String(r[cl] == null ? '' : r[cl]).trim(); if (!lab) continue; const tot = parseNum(r[ct]); const n = cn >= 0 ? parseNum(r[cn]) : null;
          if (/^total/i.test(lab)) { ck.total = tot; ck.n = n; continue; }
          if (/settled through lc/i.test(lab)) { const mm = lab.match(/\((\d+)\s+supplier/i); ck.lc = { n: mm ? +mm[1] : null, total: tot, names: [] }; continue; }
          if (/^\s/.test(String(r[cl])) && ck.lc) { ck.lc.names.push(lab); continue; }
          if (res.lines.some(l => norm(l.name) === norm(lab)) || ck.total == null) ck.lines.push({ name: lab, n, total: tot });
        }
        if (ck.lines.length || ck.total != null) { res.check = ck; break; }
      }
    }
    if (res.check) {   // compare with what was read from the flat list
      const byLine = {}; res.suppliers.forEach(sp => { const l = res.lines.find(x => x.id === sp.line_id); const k = norm(l ? l.name : ''); byLine[k] = byLine[k] || { n: 0, t: 0 }; byLine[k].n++; byLine[k].t += sp.total_usd; });
      res.check.lines.forEach(l => { const g = byLine[norm(l.name)] || { n: 0, t: 0 }; l.readN = g.n; l.readTotal = r2(g.t); l.ok = (l.n == null || l.n === g.n) && Math.abs((l.total || 0) - g.t) < 1; });
      const tn = res.suppliers.length, tt = res.suppliers.reduce((a, sp) => a + sp.total_usd, 0);
      res.check.readN = tn; res.check.readTotal = r2(tt); res.check.ok = res.check.lines.every(l => l.ok) && (res.check.n == null || res.check.n === tn) && (res.check.total == null || Math.abs(res.check.total - tt) < 1);
    }
    res.kind = !res.hasDivision && (res.report || res.check) ? 'system' : 'planning';
    const m = String(fileName || '').match(/(\d{4})-(\d{2})-(\d{2})/) || String(fileName || '').match(/(\d{2})-(\d{2})-(\d{4})/);
    if (m) res.payables_as_at = m[1].length === 4 ? m[1] + '-' + m[2] + '-' + m[3] : m[3] + '-' + m[2] + '-' + m[1];
    if (res.report && res.report.as_at) res.payables_as_at = res.report.as_at;   // the report's own date wins over the file name
    return res;
  }
  // what an upload changes: suppliers updated / added / cleared, lines added
  function planImport(S, P, opts) {
    const o = opts || {}; const ops = { suppliers: [], lines: [], payments: [], receipts: [], fixed: [], removePayments: [], removeReceipts: [], removeFixed: [] };
    const have = S.supMap || {}; const seen = new Set();
    const useDiv = o.divisions !== false && P.hasDivision !== false; let divChanged = 0; const divMoves = {};
    P.suppliers.forEach(s => {
      seen.add(s.id); const old = have[s.id];
      const dep = useDiv ? (s.department_id || (old && old.department_id) || null) : (old ? old.department_id || null : s.department_id || null);
      if (old && useDiv && s.department_id && supplierDept(old, S.lineMap) !== s.department_id) { divChanged++; divMoves[s.department_id] = (divMoves[s.department_id] || 0) + 1; }
      ops.suppliers.push({ ...s, department_id: dep });
    });
    const deptIds0 = new Set((S.departments || []).map(d => d.id));
    ops.departments = (P.departments || []).filter(d => !deptIds0.has(d.id)).map((d, i) => ({ id: d.id, name: d.name, sort: (S.departments || []).length + i + 1 }));
    ops.dept_access = ops.departments.filter(d => !(S.accessMap || {})[d.id]).map(d => ({ id: d.id, ...JSON.parse(JSON.stringify((DEFAULT_ACCESS.find(a => a.id === d.id) || NEW_DEPT_ACCESS))) })).map(a => ({ id: a.id, pages: a.pages, actions: a.actions }));
    let cleared = 0; (S.suppliers || []).forEach(s => { if (!seen.has(s.id) && !s.manual && (s.total_usd || s.active !== false)) { cleared++; ops.suppliers.push({ ...s, total_usd: 0, usd_incl: 0, usd_only: 0, eur_usd: 0, gbp_usd: 0, lkr: 0, age1: 0, age2: 0, age3: 0, age4: 0, age5: 0, active: false }); } });
    const lineIds = new Set((S.lines || []).map(l => l.id)); P.lines.forEach(l => { if (!lineIds.has(l.id)) ops.lines.push({ ...l, sort: (S.lines || []).length + ops.lines.length + 1 }); });
    if (o.plans) {   // only the parts the workbook actually has are replaced; a report without them never deletes anything
      if (P.payments.length) { ops.removePayments = (S.payments || []).map(p => p.id); ops.payments = P.payments; }
      if (P.receipts.length) { ops.removeReceipts = (S.receipts || []).map(r => r.id); ops.receipts = P.receipts; }
      if (P.fixed.length) { ops.removeFixed = (S.fixed || []).map(f => f.id); ops.fixed = P.fixed; }
    }
    const added = P.suppliers.filter(s => !have[s.id]).length;
    return { ops, summary: { suppliers: P.suppliers.length, added, updated: P.suppliers.length - added, cleared, newLines: ops.lines.length, total: P.suppliers.reduce((a, s) => a + (+s.total_usd || 0), 0), divChanged, divMoves, newDepts: ops.departments.map(d => d.name) } };
  }

  function planDivisions(S, P) {
    const have = S.supMap || {}; const changes = []; const missing = [];
    P.suppliers.forEach(sp => { if (!sp.department_id) return; const old = have[sp.id]; if (!old) { missing.push(sp); return; } if (old.department_id !== sp.department_id) { const from = supplierDept(old, S.lineMap); changes.push({ row: { ...old, department_id: sp.department_id }, from, to: sp.department_id, moved: from !== sp.department_id }); } });
    const deptIds0 = new Set((S.departments || []).map(d => d.id));
    const departments = (P.departments || []).filter(d => !deptIds0.has(d.id)).map((d, i) => ({ id: d.id, name: d.name, sort: (S.departments || []).length + i + 1 }));
    const access = departments.filter(d => !(S.accessMap || {})[d.id]).map(d => { const a = DEFAULT_ACCESS.find(x => x.id === d.id) || NEW_DEPT_ACCESS; return { id: d.id, pages: { ...a.pages }, actions: { ...a.actions } }; });
    return { changes, missing, departments, access, withDivision: P.suppliers.filter(sp => sp.department_id).length };
  }
  // ---------- fixed payment list (e.g. "Fixed Payment Calendar": Payment Date · Type · Payment Item · Consern · Amount · Status) ----------
  const QUARTER_MONTHS = [1, 4, 7, 10];   // quarterly items (e.g. SD) fall due in the month after each quarter end
  function parseTiming(v) {
    const iso = excelSerialToISO(v); if (iso) return { due_day: String(+iso.slice(8)), frequency: 'monthly', needsDate: false, text: fmtDate(iso) };
    const t = String(v == null ? '' : v).trim(); const k = t.toLowerCase();
    const frequency = /quart|quater/.test(k) ? 'quarterly' : /annual|yearly/.test(k) ? 'once' : 'monthly';
    let due = null, needsDate = false;
    if (/first/.test(k)) due = '1';
    else if (/last|month[- ]end|end of/.test(k)) due = 'last';
    else { const m = k.match(/(\d{1,2})\s*(st|nd|rd|th)?\b/); if (m && +m[1] >= 1 && +m[1] <= 31) due = String(+m[1]); }
    if (!due) { due = 'last'; needsDate = true; }   // "Within the month" or blank: month end until someone sets the day
    return { due_day: due, frequency, needsDate, text: t };
  }
  function parseFixedList(XLSX, wb) {
    const res = { items: [], warnings: [], sheet: null, currency: null, total: 0 };
    const pick1 = (hh, names) => hh.findIndex(h => names.some(n => h === n || h.startsWith(n)));
    for (const name of wb.SheetNames) {
      const rr = sheetRows(XLSX, wb.Sheets[name]);
      for (let i = 0; i < Math.min(20, rr.length); i++) {
        const hh = (rr[i] || []).map(norm);
        const ci = pick1(hh, ['payment item', 'item', 'description', 'payee', 'particulars', 'details', 'expense', 'fixed payment', 'name']);
        const ca = pick1(hh, ['amount', 'estimate', 'value', 'monthly', 'budget', 'lkr', 'usd', 'rs']);
        if (ci < 0 || ca < 0 || hh.includes('vendor no.')) continue;
        const cd = pick1(hh, ['payment date', 'due', 'date', 'pay day', 'deadline', 'timing', 'when']);
        const ct = pick1(hh, ['type', 'category', 'group', 'head']); const cb = pick1(hh, ['consern', 'concern', 'basis', 'nature', 'how']);
        const cs = pick1(hh, ['status', 'paid']); const cc = pick1(hh, ['currency', 'ccy', 'cur']);
        if (/usd/.test(hh[ca])) res.currency = 'USD'; else if (/lkr|rs/.test(hh[ca])) res.currency = 'LKR';
        res.sheet = name; let cat = null;
        for (let j = i + 1; j < rr.length; j++) {
          const r = rr[j] || []; const first = norm(r[0]) || norm(r[cd >= 0 ? cd : 0]);
          if (/^totals?\b/.test(first) || /^totals?\b/.test(norm(r[ci]))) break;
          if (ct >= 0 && r[ct] != null && String(r[ct]).trim()) cat = String(r[ct]).trim();
          const item = r[ci] == null ? '' : String(r[ci]).trim(); const amt = parseNum(r[ca]);
          if (!item && amt == null) continue;
          if (!item) { res.warnings.push('Row ' + (j + 1) + ' has an amount but no item — skipped'); continue; }
          let category = cat || 'Other fixed'; const ki = item.toLowerCase();
          // the list's Type is filled down; a few items clearly belong elsewhere ("Salary Amount", "BOC Loan", "Live stock insurance")
          if (/^salar/.test(ki)) category = 'Salaries'; else if (/\bloan\b/.test(ki) && !/lease/.test(ki)) category = 'Loan repayments'; else if (/insurance/.test(ki)) category = 'Insurance';
          const tm = parseTiming(cd >= 0 ? r[cd] : null); const basis = cb >= 0 && r[cb] != null ? String(r[cb]).trim() : '';
          const st = cs >= 0 ? r[cs] : null; const cur = cc >= 0 && r[cc] ? String(r[cc]).trim().toUpperCase() : null;
          const desc = /^(h\/o|ho|codbay|nursery|trinco)$/i.test(item) && cat ? cat + ' - ' + item : item;   // "Electricity" + "Codbay" → "Electricity - Codbay"
          res.items.push({ category, description: desc, timing: tm.text, due_day: tm.due_day, frequency: tm.frequency, needsDate: tm.needsDate, basis, amount: amt, currency: cur === 'USD' || cur === 'LKR' ? cur : null, paid: st === true || /^(paid|yes|true|done)$/i.test(String(st || '')) });
          res.total += amt || 0;
        }
        break;
      }
      if (res.sheet) break;
    }
    if (!res.sheet) res.warnings.push('No sheet with an item and an amount column was found.');
    return res;
  }
  function planFixedImport(S, P, opts) {
    const o = opts || {}; const cur = o.currency || P.currency || 'LKR'; const st = S.settings || {};
    const prev = {}; (S.fixed_master || []).forEach(m => { prev[m.id] = m; }); const balSups = (S.suppliers || []).filter(x => +x.total_usd > 0.5);
    const used = new Set(); const masters = P.items.map((it, i) => {
      let id = 'fx-' + slug(it.description).slice(0, 48); let n = 2; while (used.has(id)) id = id.replace(/-\d+$/, '') + '-' + n++; used.add(id);
      return { id, category: it.category, description: it.description, currency: it.currency || cur, amount: it.amount, due_day: it.due_day, frequency: it.frequency, active: true, sort: i + 1, note: [it.timing, it.basis].filter(Boolean).join(' · ') + (it.needsDate ? ' — set the day' : '') };
    });
    masters.forEach(m => { const p = prev[m.id]; if (p && p.supplier_id !== undefined) m.supplier_id = p.supplier_id || null; else { const sp = fixedSupplierMatch(m.description, balSups); m.supplier_id = sp ? sp.id : null; } });
    const ids = new Set(masters.map(m => m.id));
    const removeMasters = o.replace ? (S.fixed_master || []).filter(m => !ids.has(m.id)).map(m => m.id) : [];
    const months = o.months === false ? [] : monthsInRange(st.period_start, st.period_end); const MON3 = MON;
    const have = new Set((S.fixed || []).map(f => f.id)); const entries = [];
    masters.forEach(m => months.forEach(mo => {
      if (m.frequency === 'quarterly' && !QUARTER_MONTHS.includes(mo.m)) return; if (m.frequency === 'once') return;
      const id = m.id + '-' + mo.key; if (have.has(id) || (S.fixed || []).some(f => f.master_id === m.id && (f.fdate || '').slice(0, 7) === mo.key)) return;
      entries.push({ id, fdate: dayInMonth(mo.y, mo.m, m.due_day), category: m.category, description: m.description + ' - ' + MON3[mo.m - 1], currency: m.currency, amount: m.amount, note: m.note, master_id: m.id });
    }));
    // empty placeholders (no amount) that the new list covers, e.g. "Salaries - Dec" from the payables workbook
    const cats = new Set(masters.map(m => m.category)); const covers = f => !(+f.amount) && !f.master_id && (cats.has(f.category) || (f.category === 'Amana Takaful' && cats.has('Insurance')));
    const removeEntries = o.clean ? (S.fixed || []).filter(covers).map(f => f.id) : [];
    const usdMonth = masters.reduce((a, m) => a + (m.frequency === 'monthly' ? usdOf(m.amount, m.currency, st) : 0), 0);
    return { masters, removeMasters, entries, removeEntries, months, currency: cur, usdMonth, needsDate: masters.filter(m => /set the day/.test(m.note)).length, placeholders: (S.fixed || []).filter(covers).length, linked: new Set(masters.filter(m => m.supplier_id).map(m => m.supplier_id)).size };
  }
  // a fixed payment that is also a supplier in the payables list (paid "aged by invoice") — so it is not planned twice
  const GENERIC = new Set('electricity water codbay nursery trinco rent rents vehicle bike house meal meals suppliers supplier tea float salary amount loan bills bill staff hotline statutory payments payment warehouse packing material consultancy secretary professional lease entry month extra truck frezer freezer car cars insurance acc and the pvt ltd private limited company plc holdings enterprises traders mr ms mrs fee fees dialog mobitel kumara perera silva fernando mohamed bandara'.split(' '));
  const toks = s0 => norm(s0).replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter(w => w.length >= 4 && !GENERIC.has(w) && !/^\d+$/.test(w));
  function lev(a, b) { const m = a.length, n = b.length; if (Math.abs(m - n) > 2) return 9; const d = Array.from({ length: m + 1 }, (_, i) => [i]); for (let j = 1; j <= n; j++) d[0][j] = j; for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[m][n]; }
  const tokEq = (a, b) => a === b || (a.length >= 5 && b.length >= 5 && (a.startsWith(b) || b.startsWith(a))) || (a.length >= 7 && b.length >= 7 && lev(a, b) <= 2);
  function fixedSupplierMatch(desc, suppliers) {
    const ft = toks(desc); if (!ft.length) return null; let best = null, bs = 0;
    (suppliers || []).forEach(sp => { const st = toks(sp.name); const sc = ft.filter(a => st.some(b => tokEq(a, b))).length; if (sc > bs || (sc === bs && sc && (+sp.total_usd || 0) > (+(best || {}).total_usd || 0))) { bs = sc; best = sp; } });
    return bs >= 1 ? best : null;
  }

  // ---------- Loan repayment schedule (e.g. "Combined DFCC debt service — monthly") ----------
  // One row per month: a month / month-start date, component columns (term loan capital / interest / charges,
  // import principal / interest …), a TOTAL column; a TOTAL row ends it. Components are grouped by their header:
  // "term" → term loan, "import" → import loans, anything else → the loan.
  // the Payment Planner's "Bank status" workbook: every account's cash book (BC) and bank statement balance and the
  // funds on hold, by currency. The file keeps formulas without saved results, so totals are worked out from the rows.
  function parseBankStatus(XLSX, wb) {
    const res = { asAt: null, rate: null, accounts: [], warnings: [], sheet: null, tot: null };
    const MONS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
    const text = wb.SheetNames.map(n => sheetRows(XLSX, wb.Sheets[n]).slice(0, 15).flat().filter(v => typeof v === 'string').join(' \n ')).join(' \n ');
    const md = text.match(/\bas at\s+(\d{1,2})[-\s\/]([A-Za-z]{3})[A-Za-z]*[-\s\/,]+(\d{4})/i) || text.match(/\bas at\s+(\d{4})-(\d{2})-(\d{2})/i);
    if (md) { if (/^\d{4}$/.test(md[1])) res.asAt = md[1] + '-' + md[2] + '-' + md[3]; else if (MONS[md[2].toLowerCase()]) res.asAt = md[3] + '-' + String(MONS[md[2].toLowerCase()]).padStart(2, '0') + '-' + String(+md[1]).padStart(2, '0'); }
    const mr = text.match(/LKR at\s*([\d,]+(?:\.\d+)?)/i); if (mr) res.rate = parseNum(mr[1]);
    const name = wb.SheetNames.find(n => /bank status/i.test(n)) || wb.SheetNames[0]; res.sheet = name;
    const R = sheetRows(XLSX, wb.Sheets[name]); let cur = null, col = null;
    const numv = v => typeof v === 'number' ? v : (v == null || v === '' ? null : parseNum(v));
    for (const row0 of R) {
      const row = row0 || []; const a = norm(row[0]);
      const sec = a.match(/^(lkr|usd) accounts/); if (sec) { cur = sec[1].toUpperCase(); col = null; continue; }
      const hdr = row.map(norm); const ci = f => hdr.findIndex(f);
      if (ci(x => /^cash book actual/.test(x)) >= 0) { col = { bank: ci(x => x === 'bank'), acct: ci(x => x === 'account'), bc: ci(x => /^bc account/.test(x)), book: ci(x => /^cash book actual/.test(x)), stmt: ci(x => /^bank actual/.test(x)), hold: ci(x => /^on hold/.test(x)), asat: ci(x => /^statement balance as at/.test(x)), status: ci(x => x === 'status'), note: ci(x => x === 'note') }; continue; }
      if (!cur || !col) continue;
      if (/^total/.test(a)) { col = null; continue; }
      const acct = String(row[col.acct] ?? '').trim(), bc = String(row[col.bc] ?? '').trim(); if (!acct && !bc) continue;
      const book = numv(row[col.book]), stmt = col.stmt >= 0 ? numv(row[col.stmt]) : null, hold = col.hold >= 0 ? numv(row[col.hold]) || 0 : 0;
      if (book == null && stmt == null) continue;
      const sa = col.asat >= 0 ? row[col.asat] : null;
      res.accounts.push({ currency: cur, bank: String(row[col.bank] ?? '').trim(), account: acct, bc, book: book || 0, stmt, hold, stmt_as_at: typeof sa === 'number' ? excelSerialToISO(sa) : String(sa ?? '').trim(), status: col.status >= 0 ? String(row[col.status] ?? '').trim() : '', note: col.note >= 0 ? String(row[col.note] ?? '').trim() : '' });
    }
    if (!res.accounts.length) { res.warnings.push('No bank accounts found — this does not look like a Bank status workbook.'); return res; }
    if (!res.asAt) res.warnings.push('The "as at" date was not found in the file — set it before saving.');
    const rate = res.rate || null; const usd = (v, c) => c === 'USD' ? v : rate ? v / rate : 0;
    const t = { bookActual: 0, bankActual: 0, hold: 0, byCur: {} };
    res.accounts.forEach(x => { x.book_usd = usd(x.book, x.currency); x.stmt_usd = x.stmt == null ? null : usd(x.stmt, x.currency); x.hold_usd = usd(x.hold, x.currency);
      t.bookActual += x.book_usd; t.bankActual += x.stmt_usd || 0; t.hold += x.hold_usd; const b = t.byCur[x.currency] = t.byCur[x.currency] || { n: 0, book: 0, stmt: 0, hold: 0 }; b.n++; b.book += x.book; b.stmt += x.stmt || 0; b.hold += x.hold; });
    t.bookAvail = t.bookActual - t.hold; t.bankAvail = t.bankActual - t.hold; res.tot = t;
    if (!rate && res.accounts.some(x => x.currency !== 'USD')) res.warnings.push('The LKR rate was not found in the file.');
    return res;
  }
  function parseLoanSchedule(XLSX, wb) {
    const res = { rows: [], lender: null, title: null, sheet: null, groups: [], parts: [], warnings: [], check: null };
    for (const name of wb.SheetNames) {
      const R = sheetRows(XLSX, wb.Sheets[name]); let h = -1;
      for (let i = 0; i < Math.min(R.length, 20); i++) { const t = (R[i] || []).map(norm); if (t.some(x => x === 'month start' || x === 'month' || x === 'due date' || x === 'date') && t.some(x => /total/.test(x)) && t.some(x => /capital|principal|interest|instal/.test(x))) { h = i; break; } }
      if (h < 0) continue;
      const hdr = R[h].map(norm); const cDate = [hdr.indexOf('month start'), hdr.indexOf('due date'), hdr.indexOf('date'), hdr.indexOf('month')].find(c => c >= 0);
      const cTot = hdr.findIndex(x => /^total/.test(x)); const comp = [];
      hdr.forEach((x, c) => { if (!x || c === cDate || c === cTot || c === hdr.indexOf('month') || /cumulative|balance|outstanding|^total/.test(x)) return; if (/capital|principal|interest|charge|commission|fee|instal/.test(x)) comp.push({ c, label: String(R[h][c]).trim(), group: /term/.test(x) ? 'term' : /import/.test(x) ? 'import' : 'loan' }); });
      if (!comp.length) continue;
      const title = (R.slice(0, h).flat().find(v => typeof v === 'string' && v.trim()) || '').trim(); res.title = title; res.sheet = name;
      const known = title.match(/\b(DFCC|BOC|HNB|NSB|NDB|COMBANK|SAMPATH|PEOPLE'?S|AMANA|SEYLAN|HSBC|NTB|PABC|UNION|CARGILLS|LOLC|SDB)\b/i);
      const generic = (title.match(/\b[A-Z][A-Z&]{1,9}\b/g) || []).find(w => !/^(COMBINED|MONTHLY|WEEKLY|TOTAL|LOAN|LOANS|DEBT|SERVICE|SCHEDULE|REPAYMENT|REPAYMENTS|TERM|IMPORT|BANK|PLC|USD|LKR|CASH|THE|AND)$/.test(w));
      res.lender = known ? known[1].toUpperCase() : generic || null; res.parts = comp.map(x => ({ label: x.label, group: x.group })); res.groups = [...new Set(comp.map(x => x.group))];
      let sheetTotal = null;
      for (let i = h + 1; i < R.length; i++) {
        const row = R[i] || []; const first = norm(row[0]);
        if (/^total/.test(first)) { sheetTotal = +row[cTot] || null; break; }
        const v = row[cDate]; const iso = typeof v === 'number' ? excelSerialToISO(v) : v instanceof Date ? fromDate(v) : isISO(String(v || '').slice(0, 10)) ? String(v).slice(0, 10) : null;
        if (!iso) continue;
        const parts = comp.map(x => ({ label: x.label, group: x.group, amount: +row[x.c] || 0 }));
        const by = {}; parts.forEach(p => { by[p.group] = (by[p.group] || 0) + p.amount; });
        const total = parts.reduce((a, p) => a + p.amount, 0);
        res.rows.push({ date: iso, month: iso.slice(0, 7), parts, by, total, sheetRowTotal: cTot >= 0 ? +row[cTot] || 0 : null });
      }
      const sum = res.rows.reduce((a, r) => a + r.total, 0);
      res.check = { rows: res.rows.length, sum, sheetTotal, ok: sheetTotal == null || Math.abs(sum - sheetTotal) < 1, rowMismatch: res.rows.filter(r => r.sheetRowTotal != null && Math.abs(r.total - r.sheetRowTotal) > 0.5).length };
      break;
    }
    if (!res.rows.length) res.warnings.push('No loan schedule found (needs a header row with a Month / Month start column, capital or interest columns and a Total column).');
    return res;
  }
  const LOAN_GROUP = { term: 'term loan', import: 'import loans', loan: 'loan' };
  // fixed lines from a loan schedule: one line per month and group, from the period's first month on (earlier months are history).
  // ids loan-<lender>-<group>-YYYY-MM, so uploading a newer schedule replaces the same lines; lines of months that dropped out are removed.
  function planLoanImport(S, P, opts) {
    const o = opts || {}; const st = S.settings || {}; const lender = (o.lender || P.lender || 'Loan').trim(); const key = slug(lender) || 'loan';
    const from = o.from || (isISO(st.period_start) ? st.period_start.slice(0, 7) : localToday().slice(0, 7)); const day = o.day || 14; const cur = o.currency || 'USD';
    const prefix = 'loan-' + key + '-'; const entries = [];
    P.rows.filter(r => r.month >= from).forEach(r => {
      const y = +r.month.slice(0, 4), m = +r.month.slice(5, 7);
      Object.keys(r.by).forEach(g => { const amt = r2(r.by[g]); if (!(amt > 0.004)) return;
        const parts = r.parts.filter(p => p.group === g && p.amount > 0.004).map(p => p.label.replace(/^(term loan|import)\s*/i, '').toLowerCase() + ' ' + fmt(p.amount, 2)).join(' · ');
        entries.push({ id: prefix + g + '-' + r.month, fdate: dayInMonth(y, m, day), category: 'Loan repayments', description: lender + ' ' + LOAN_GROUP[g] + ' - ' + MON[m - 1] + ' ' + y, currency: cur, amount: amt, note: parts + (o.note ? ' · ' + o.note : ''), master_id: null }); });
    });
    const ids = new Set(entries.map(e => e.id)); const have = new Set((S.fixed || []).map(f => f.id));
    const remove = (S.fixed || []).filter(f => f.id.startsWith(prefix) && !ids.has(f.id) && (f.id.slice(-7) >= from)).map(f => f.id);
    const inPeriod = entries.filter(e => e.fdate >= st.period_start && e.fdate <= st.period_end);
    return { lender, key, entries, remove, from, day, currency: cur, isNew: entries.filter(e => !have.has(e.id)).length, inPeriod, usdPeriod: inPeriod.reduce((a, e) => a + usdOf(e.amount, e.currency, st), 0), total: entries.reduce((a, e) => a + e.amount, 0), last: entries.length ? entries[entries.length - 1].fdate : null };
  }
  function uid(prefix) { return (prefix || 'x') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8); }
  function pick(table, row) { const cols = SCHEMA[table]; const o = {}; cols.forEach(c => { if (row[c] !== undefined) o[c] = row[c]; }); return o; }

  return { PAGES, ACTIONS, LEVELS, GUEST, DEFAULT_DEPARTMENTS, DEFAULT_ACCESS, NEW_DEPT_ACCESS, FIXED_CATEGORIES, CONFIDENCE, CURRENCIES, SCHEMA, AGE_BANDS,
    isISO, addDays, localToday, fixedCutoff, fixedBreakdown, projStart, parseBankStatus, daysBetween, rangeDays, fmtDate, dow, monthsInRange, dayInMonth, excelSerialToISO, toDate, fromDate,
    r2, usdOf, fmt, parseNum, isAdmin, deptOf, level, canView, canEdit, can, supplierDept, fixedLock, planBlock, fixedBlock, fixedPaid,
    indexState, payRounds, compute, dayItems, movementDays, supplierSummary, parsePayables, planImport, planDivisions, parseTiming, parseFixedList, planFixedImport, fixedSupplierMatch, parseLoanSchedule, planLoanImport, QUARTER_MONTHS, uid, pick, slug, norm };
});

/* Oceanpick Cash Availability — UI (Preact + htm, no build step). */
(function () {
  'use strict';
  const { html, render, useState, useEffect, useMemo, useRef } = window.htmPreact;
  const L = window.CALogic;
  const { fmt, fmtDate } = L;

  // ------------------------------------------------------------------ global state
  const G = {
    store: null, mode: null, phase: 'loading', error: null, claudeId: null, owner: false, me: null, session: null, recovery: false,
    data: { settings: [], departments: [], lines: [], dept_access: [], app_users: [], suppliers: [], payments: [], receipts: [], fixed: [], fixed_master: [], audit: [] },
    loaded: {}, slow: false, viewAs: null, ver: 0, toasts: [], unsubs: []
  };
  const subs = new Set();
  function emit() { G.ver++; subs.forEach(f => f()); }
  function useG() { const [, set] = useState(0); useEffect(() => { const f = () => set(x => x + 1); subs.add(f); return () => subs.delete(f); }, []); return G; }
  let cacheVer = -1, cacheS = null;
  function S() { if (cacheVer === G.ver && cacheS) return cacheS; const d = G.data; cacheS = L.indexState({ ...d, settings: d.settings.find(s => s.id === 'main') || null }); cacheVer = G.ver; return cacheS; }
  function ctx() {
    const s = S(); const users = G.data.app_users;
    if (G.viewAs) return { user: users.find(u => u.id === G.viewAs) || null, owner: false, access: s.accessMap, viewing: true };
    if (G.mode === 'supabase') { const id = G.session && G.session.user && G.session.user.id; return { user: users.find(u => u.id === id) || G.me, owner: false, access: s.accessMap }; }
    return { user: users.find(u => u.claude_id && u.claude_id === G.claudeId) || null, owner: G.owner, access: s.accessMap };
  }
  function actorId() { const c = ctx(); if (G.mode === 'supabase') return G.session && G.session.user.id; const real = G.data.app_users.find(u => u.claude_id && u.claude_id === G.claudeId); return real ? real.id : (G.claudeId ? 'claude:' + G.claudeId : null); }
  function whoName(id) {
    if (!id) return '—'; const u = G.data.app_users.find(x => x.id === id || (x.claude_id && 'claude:' + x.claude_id === id));
    if (u) return u.name || u.email || 'User'; if (String(id).startsWith('claude:')) return id === 'claude:' + G.claudeId ? (G.owner ? 'Owner (you)' : 'You') : 'Artifact owner'; return 'Someone';
  }
  const deptName = id => id === L.GUEST ? 'No department' : ((S().deptMap[id] || {}).name || id || '—');

  function toast(msg, kind) { const t = { id: Math.random(), msg, kind: kind || 'ok' }; G.toasts = [...G.toasts, t]; emit(); setTimeout(() => { G.toasts = G.toasts.filter(x => x !== t); emit(); }, kind === 'err' ? 7000 : 3200); }
  const errMsg = e => (e && (e.message || e.code)) || String(e);

  function localUpsert(t, row) { const arr = G.data[t] || []; const i = arr.findIndex(r => r.id === row.id); const next = [...arr]; const r = { ...(i >= 0 ? arr[i] : {}), ...row, updated_by: actorId(), updated_at: new Date().toISOString() }; if (i >= 0) next[i] = r; else next.push(r); G.data[t] = next; emit(); }
  function localRemove(t, id) { G.data[t] = (G.data[t] || []).filter(r => r.id !== id); emit(); }
  async function save(t, row, what) {
    const prev = G.data[t]; localUpsert(t, row);
    try { await G.store.upsert(t, row); if (G.mode === 'artifact') G.store.log({ tbl: t, op: 'save', row_id: row.id, detail: what || null, user_name: whoName(actorId()) }); return true; }
    catch (e) { G.data[t] = prev; emit(); toast('Not saved: ' + errMsg(e), 'err'); return false; }
  }
  async function del(t, id, what) {
    const prev = G.data[t]; localRemove(t, id);
    try { await G.store.remove(t, id); if (G.mode === 'artifact') G.store.log({ tbl: t, op: 'delete', row_id: id, detail: what || null, user_name: whoName(actorId()) }); return true; }
    catch (e) { G.data[t] = prev; emit(); toast('Not deleted: ' + errMsg(e), 'err'); return false; }
  }
  const setSettings = (patch, what) => save('settings', { ...S().settings, ...patch, id: 'main' }, what);

  // ------------------------------------------------------------------ boot
  async function boot() {
    try {
      G.store = await window.CAStore.createStore(); G.mode = G.store.mode;
      const info = await G.store.init();
      if (G.mode === 'artifact') { G.claudeId = info.claudeId; G.owner = info.owner; startWatching(); }
      else {
        G.session = info.session;
        G.store.onAuth = async (ev, s) => { G.session = s; if (ev === 'PASSWORD_RECOVERY') { G.recovery = true; emit(); return; } if (ev === 'SIGNED_OUT') { stopWatching(); G.me = null; G.phase = 'signin'; emit(); } };
        if (/type=recovery/.test(location.hash)) G.recovery = true;
        if (G.session) await afterSignIn(); else { G.phase = 'signin'; emit(); }
      }
    } catch (e) { G.phase = 'error'; G.error = errMsg(e); emit(); }
  }
  async function afterSignIn() {
    G.phase = 'loading'; emit();
    try { G.me = await G.store.me(); } catch (e) { G.me = null; }
    if (!G.me || G.me.active === false) { G.phase = 'notsetup'; emit(); return; }
    startWatching();
  }
  function startWatching() {
    stopWatching(); G.phase = 'loading'; G.loaded = {}; G.slow = false; emit();
    const timer = setTimeout(() => { G.slow = true; emit(); }, 10000);
    window.CAStore.TABLES.forEach(t => {
      const un = G.store.watch(t, rows => {
        G.data[t] = t === 'audit' ? [...rows].sort((a, b) => (a.at < b.at ? 1 : -1)) : rows; G.loaded[t] = true;
        if (G.loaded.settings && G.loaded.app_users && G.loaded.dept_access && G.phase === 'loading') { clearTimeout(timer); G.phase = 'ready'; G.slow = false; }
        emit();
      }, e => { if (t !== 'audit') { toast('Lost the live connection to ' + t + ': ' + errMsg(e), 'err'); } });
      G.unsubs.push(un);
    });
  }
  function stopWatching() { G.unsubs.forEach(u => { try { u && u(); } catch (e) { /* ignore */ } }); G.unsubs = []; }

  // ------------------------------------------------------------------ routing
  const ROUTES = { cash: 'dashboard', fixed: 'fixed', receipts: 'receipts', suppliers: 'suppliers', 'paid-as-fixed': 'apfixed', payables: 'payables', activity: 'activity', access: 'admin' };
  const HASH = Object.fromEntries(Object.entries(ROUTES).map(([h, p]) => [p, h]));
  function usePage() { const get = () => ROUTES[(location.hash || '').slice(1)] || 'dashboard'; const [p, setP] = useState(get()); useEffect(() => { const f = () => setP(get()); window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []); return p; }
  const go = page => { location.hash = HASH[page] || 'cash'; };

  // ------------------------------------------------------------------ small components
  function Num({ value, onCommit, disabled, placeholder, cls, title, dp }) {
    const show = v => (v == null || v === '' || +v === 0) ? '' : (+v).toLocaleString('en-US', { maximumFractionDigits: dp == null ? 2 : dp });
    const [t, setT] = useState(show(value)); const focused = useRef(false);
    useEffect(() => { if (!focused.current) setT(show(value)); }, [value]);
    const commit = () => { focused.current = false; const v = L.parseNum(t); const old = value == null || value === '' ? null : +value; if ((v || null) !== (old || null)) onCommit(v); else setT(show(value)); };
    return html`<input class=${'num ' + (cls || '')} inputmode="decimal" value=${t} disabled=${disabled} placeholder=${placeholder || ''} title=${title || ''}
      onFocus=${e => { focused.current = true; e.target.select(); }} onInput=${e => setT(e.target.value)} onBlur=${commit}
      onKeyDown=${e => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { setT(show(value)); focused.current = false; e.target.blur(); } }} />`;
  }
  function Txt({ value, onCommit, disabled, placeholder, cls }) {
    const [t, setT] = useState(value || ''); const f = useRef(false);
    useEffect(() => { if (!f.current) setT(value || ''); }, [value]);
    return html`<input class=${'txt ' + (cls || '')} value=${t} disabled=${disabled} placeholder=${placeholder || ''} onFocus=${() => { f.current = true; }} onInput=${e => setT(e.target.value)}
      onBlur=${() => { f.current = false; if ((t || '') !== (value || '')) onCommit(t.trim() || null); }} onKeyDown=${e => { if (e.key === 'Enter') e.target.blur(); }} />`;
  }
  const DateIn = ({ value, onCommit, disabled, cls }) => html`<input type="date" class=${'date ' + (cls || '')} value=${value || ''} disabled=${disabled} onChange=${e => onCommit(e.target.value || null)} />`;
  const Sel = ({ value, options, onChange, disabled, cls }) => html`<select class=${cls || ''} value=${value == null ? '' : value} disabled=${disabled} onChange=${e => onChange(e.target.value)}>${options.map(o => Array.isArray(o) ? html`<option value=${o[0]}>${o[1]}</option>` : html`<option value=${o}>${o}</option>`)}</select>`;
  function Dialog({ title, onClose, children, wide }) {
    useEffect(() => { const f = e => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f); }, []);
    return html`<div class="scrim" onClick=${e => { if (e.target.classList.contains('scrim')) onClose(); }}><div class=${'dialog' + (wide ? ' wide' : '')} role="dialog" aria-label=${title}>
      <div class="dlg-head"><h3>${title}</h3><button class="icon" onClick=${onClose} aria-label="Close">✕</button></div><div class="dlg-body">${children}</div></div></div>`;
  }
  const Tile = ({ label, value, sub, tone, op, onClick, hint }) => html`<div class=${'tile ' + (tone || '') + (onClick ? ' click' : '')} onClick=${onClick} title=${hint || ''} role=${onClick ? 'button' : null} tabindex=${onClick ? 0 : null} onKeyDown=${onClick ? e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } } : null}><div class="t-label">${op ? html`<span class="op">${op}</span>` : ''}${label}</div><div class="t-val">${value}</div>${sub ? html`<div class="t-sub">${sub}</div>` : ''}</div>`;
  const Pill = ({ k, children }) => html`<span class=${'pill ' + (k || '')}>${children}</span>`;
  const usd = n => 'USD ' + fmt(n);
  function Section({ title, sub, actions, children, id }) { return html`<section class="card" id=${id}><div class="sec-head"><div><h2>${title}</h2>${sub ? html`<p class="sub">${sub}</p>` : ''}</div>${actions ? html`<div class="sec-act">${actions}</div>` : ''}</div>${children}</section>`; }
  function confirmBox(text, onYes) { G.confirm = { text, onYes }; emit(); }
  function ConfirmHost() { useG(); if (!G.confirm) return null; const c = G.confirm; const close = () => { G.confirm = null; emit(); }; return html`<${Dialog} title="Please confirm" onClose=${close}><p>${c.text}</p><div class="row-end"><button class="btn" onClick=${close}>Cancel</button><button class="btn primary" onClick=${() => { close(); c.onYes(); }}>Yes, go ahead</button></div><//>`; }

  // ------------------------------------------------------------------ chart
  function BalanceChart({ rows, low, onPick, base }) {
    const ref = useRef(null); const [w, setW] = useState(720); const [hv, setHv] = useState(-1);
    useEffect(() => { const el = ref.current; if (!el) return; const ro = new ResizeObserver(() => setW(el.clientWidth || 720)); ro.observe(el); return () => ro.disconnect(); }, []);
    if (!rows.length) return html`<div class="empty">Set the period to see the balance.</div>`;
    const H = 260, padL = w < 520 ? 44 : 64, padR = 14, padT = 18, padB = 30; const iw = Math.max(10, w - padL - padR), ih = H - padT - padB;
    const bmap = base && base.length ? Object.fromEntries(base.map(b => [b.d, b.close])) : null; const bOk = bmap && rows.every(r => bmap[r.d] != null);
    const vals = rows.map(r => r.close).concat(rows.map(r => r.open)).concat(bOk ? rows.map(r => bmap[r.d]) : []); let max = Math.max(0, ...vals), min = Math.min(0, ...vals); if (max === min) max = min + 1;
    const step = niceStep((max - min) / 4); max = Math.ceil(max / step) * step; min = Math.floor(min / step) * step;
    const x = i => padL + (rows.length === 1 ? iw / 2 : i * iw / (rows.length - 1)); const y = v => padT + (max - v) * ih / (max - min);
    let d = ''; rows.forEach((r, i) => { d += (i ? ' L' : 'M') + x(i).toFixed(1) + ' ' + y(r.close).toFixed(1); if (i < rows.length - 1) d += ' L' + x(i + 1).toFixed(1) + ' ' + y(r.close).toFixed(1); });
    let db = ''; if (bOk) rows.forEach((r, i) => { const v = bmap[r.d]; db += (i ? ' L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1); if (i < rows.length - 1) db += ' L' + x(i + 1).toFixed(1) + ' ' + y(v).toFixed(1); });
    const area = d + ' L' + x(rows.length - 1).toFixed(1) + ' ' + y(0).toFixed(1) + ' L' + x(0).toFixed(1) + ' ' + y(0).toFixed(1) + ' Z';
    const ticks = []; for (let v = min; v <= max + 1e-6; v += step) ticks.push(v);
    const li = rows.findIndex(r => r.d === low); const months = []; rows.forEach((r, i) => { if (i === 0 || r.d.slice(8) === '01') months.push(i); });
    const short = v => Math.abs(v) >= 1e6 ? (v / 1e6).toFixed(1) + 'm' : Math.abs(v) >= 1000 ? Math.round(v / 1000) + 'k' : String(Math.round(v));
    return html`<div class="fig" ref=${ref}><svg width=${w} height=${H} role="img" aria-label="Daily closing cash balance">
      ${ticks.map(v => html`<g><line x1=${padL} x2=${w - padR} y1=${y(v)} y2=${y(v)} class=${v === 0 ? 'axis0' : 'grid'} /><text x=${padL - 6} y=${y(v) + 4} class="tick" text-anchor="end">${short(v)}</text></g>`)}
      ${months.map(i => html`<text x=${x(i)} y=${H - 8} class="tick" text-anchor=${i === 0 ? 'start' : 'middle'}>${fmtDate(rows[i].d)}</text>`)}
      <path d=${area} class="bal-area" />${db ? html`<path d=${db} class="bal-base" />` : ''}<path d=${d} class="bal-line" />
      ${rows.map((r, i) => r.rec > 0 ? html`<g><line x1=${x(i)} x2=${x(i)} y1=${y(r.open)} y2=${y(r.open + r.rec)} class="rec-tick" /><circle cx=${x(i)} cy=${y(r.open + r.rec)} r="3.5" class="rec-dot" /></g>` : '')}
      ${rows.map((r, i) => r.tot > 0 ? html`<circle cx=${x(i)} cy=${y(r.close)} r="3" class="pay-dot" />` : '')}
      ${li >= 0 ? html`<g><circle cx=${x(li)} cy=${y(rows[li].close)} r="6" class="low-ring" /><text x=${Math.min(Math.max(x(li), padL + 60), w - padR - 60)} y=${Math.max(y(rows[li].close) - 12, 12)} class="low-lab" text-anchor="middle">Lowest ${short(rows[li].close)} · ${fmtDate(rows[li].d)}</text></g>` : ''}
      ${hv >= 0 && rows[hv] ? html`<g class="hover" pointer-events="none"><line x1=${x(hv)} x2=${x(hv)} y1=${padT} y2=${H - padB} class="hv-line" /><circle cx=${x(hv)} cy=${y(rows[hv].close)} r="5" class="hv-dot" />
        ${(() => { const r = rows[hv]; const lines = [fmtDate(r.d, true) + ' · closing ' + fmt(r.close)]; if (r.rec) lines.push('Receipts ' + fmt(r.rec)); if (r.fix) lines.push('Fixed ' + fmt(r.fix)); if (r.pay) lines.push('Suppliers ' + fmt(r.pay)); if (bOk && Math.abs(bmap[r.d] - r.close) > 0.5) lines.push('Before ' + fmt(bmap[r.d]) + ' (' + (r.close > bmap[r.d] ? '+' : '−') + fmt(Math.abs(r.close - bmap[r.d])) + ')'); lines.push(onPick ? 'Click for details' : '');
          const bw = bOk ? 200 : 168, bh = 16 * lines.filter(Boolean).length + 10; const bx = x(hv) + 10 + bw > w - padR ? x(hv) - 10 - bw : x(hv) + 10; const by = padT + 4;
          return html`<g><rect x=${bx} y=${by} width=${bw} height=${bh} rx="6" class="hv-box" />${lines.filter(Boolean).map((t, k) => html`<text x=${bx + 8} y=${by + 17 + k * 16} class=${k === 0 ? 'hv-t b' : 'hv-t'}>${t}</text>`)}</g>`; })()}</g>` : ''}
      ${onPick ? html`<rect x=${padL - 6} y=${padT} width=${iw + 12} height=${ih} fill="transparent" style="cursor:pointer"
        onMouseMove=${e => { const b = e.currentTarget.getBoundingClientRect(); const i = rows.length === 1 ? 0 : Math.round((e.clientX - b.left - 6) * (rows.length - 1) / iw); setHv(Math.max(0, Math.min(rows.length - 1, i))); }}
        onMouseLeave=${() => setHv(-1)} onClick=${() => hv >= 0 && onPick(rows[hv].d)} />` : ''}
      ${onPick ? rows.map((r, i) => r.rec > 0 || r.tot > 0 ? html`<circle cx=${x(i)} cy=${y(r.close)} r="8" class="dot-hit" tabindex="0" role="button" aria-label=${fmtDate(r.d, true) + ': ' + (r.rec ? 'receipts ' + fmt(r.rec) + ' ' : '') + (r.tot ? 'payments ' + fmt(r.tot) : '') + '. Open details'}
        onClick=${() => onPick(r.d)} onKeyDown=${e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(r.d); } }} onMouseEnter=${() => setHv(i)} onFocus=${() => setHv(i)} onBlur=${() => setHv(-1)} />` : '') : ''}
    </svg></div>`;
  }
  const dayXlOpts = s => ({ deptName, lineName: id => (s.lineMap[id] || {}).name || '', apName: f => (fixedLinks().byFixed[f.id] || {}).name || '' });
  // what is received and paid on one day of the balance, with an Excel download
  // cash balance at a glance (Fixed payments page): tiles, payment dates and the daily chart, compared with a snapshot
  let glanceChart = true; // chart shown or hidden, remembered while the app is open
  const cashSnap = (s, C) => ({ T: { ...C.T }, rows: C.rows.map(r => ({ d: r.d, close: r.close })), avail: Object.fromEntries(L.payRounds(s).map(r => [r.date, C.availOn(r.date)])) });
  function CashGlance({ base, onReset, onPick }) {
    useG(); const s = S(); const st = s.settings; const C = L.compute(s); const T = C.T; const rounds = L.payRounds(s); const [chart, setChart] = useState(glanceChart);
    const B = base && base.T; const dv = (now, was) => (B && was != null && now != null && Math.abs(now - was) > 0.5) ? now - was : 0;
    const dl = (v, goodUp) => v ? html`<span class=${(v > 0) === goodUp ? 'dlt-good' : 'dlt-bad'}>${v > 0 ? '▲' : '▼'} ${fmt(Math.abs(v))}</span>` : '';
    const changed = !!B && !!(dv(T.closing, B.closing) || dv(T.low, B.low) || dv(T.fix, B.fix) || dv(T.pay, B.pay) || dv(T.rec, B.rec) || T.lowDate !== B.lowDate || rounds.some(r => dv(C.availOn(r.date), base.avail[r.date])));
    const sub = (txt, d) => d ? html`${txt}${txt ? ' · ' : ''}${d}` : txt;
    return html`<${Section} title="Cash balance" sub=${'Updates as soon as a fixed payment\'s date or amount changes. ' + (changed ? '▲ / ▼ and the dashed line compare with the balance when you opened this page.' : 'Change a date below to see the balance move.')}
      actions=${html`${changed ? html`<button class="btn sm" onClick=${onReset} title="Compare from the figures as they are now">Reset comparison</button>` : ''}<button class="btn sm" onClick=${() => { glanceChart = !chart; setChart(!chart); }}>${chart ? 'Hide chart' : 'Show chart'}</button>`}>
      <div class="tiles six glance">
        <${Tile} label="Opening balance" value=${fmt(T.opening)} sub=${T.asAt ? 'as at ' + fmtDate(T.asAt, true) : ''} hint=${st.opening_note || ''} />
        <${Tile} op="+" label="Expected receipts" value=${fmt(T.rec)} sub=${sub('', dl(dv(T.rec, B && B.rec), true))} tone="in" />
        <${Tile} op="−" label="Fixed payments" value=${fmt(T.fix)} sub=${sub(T.fixCut ? 'due by ' + fmtDate(T.fixCut) : 'whole period', dl(dv(T.fix, B && B.fix), false))} tone="out" />
        <${Tile} op="−" label="Supplier payments" value=${fmt(T.pay)} sub=${sub('', dl(dv(T.pay, B && B.pay), false))} tone="out" />
        <${Tile} op="=" label=${'Closing ' + fmtDate(st.period_end)} value=${fmt(T.closing)} sub=${sub('', dl(dv(T.closing, B && B.closing), true))} tone=${T.closing < 0 ? 'bad' : 'key'} />
        <${Tile} label="Lowest balance" value=${fmt(T.low)} sub=${sub(T.lowDate ? fmtDate(T.lowDate, true) + (B && B.lowDate && B.lowDate !== T.lowDate ? ' (was ' + fmtDate(B.lowDate) + ')' : '') : '', dl(dv(T.low, B && B.low), true))} tone=${T.low < 0 ? 'bad' : ''} />
      </div>
      ${rounds.length ? html`<div class="roundstrip glance-strip" aria-label="Cash available on each payment date">${rounds.map(r => { const v = C.availOn(r.date); const d0 = dv(v, base && base.avail[r.date]); return html`<div class=${'rchip' + (v != null && v < 0 ? ' bad' : '')} title="The most that can still be paid on this date without the balance going below zero later"><span>${L.dow(r.date)} ${fmtDate(r.date)}</span><b>${v == null ? (r.past ? 'in opening balance' : 'outside period') : fmt(v)}</b><small>${d0 ? dl(d0, true) : r.past ? 'on or before ' + fmtDate(T.asAt || L.addDays(T.start, -1)) : 'available'}</small></div>`; })}</div>` : ''}
      ${chart ? html`<${BalanceChart} rows=${C.rows} low=${T.lowDate} onPick=${onPick} base=${changed ? base.rows : null} />` : ''}
    <//>`;
  }

  // breakdown of the fixed payments counted between two dates, by category (click a category for its payments)
  function FixedBreakdown({ from, to, label, onClose }) {
    useG(); const s = S(); const st = s.settings; const c = ctx(); const B = L.fixedBreakdown(s, from, to); const C = L.compute(s); const [open, setOpen] = useState({});
    const short = t => String(t || '').replace(/\s*-\s*(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)( \d{4})?\s*$/i, '').trim();
    const loans = B.cats.filter(x => /loan/i.test(x.category)).reduce((t, x) => t + x.usd, 0);
    const whole = !from && !to;
    return html`<${Dialog} title=${label || 'Fixed payments counted in the balance'} onClose=${onClose} wide=${true}>
      <p class="muted">${B.lines.length ? html`${fmtDate(B.from, true)} – ${fmtDate(B.to, true)} · ${B.lines.length} payment${B.lines.length === 1 ? '' : 's'} · ${st.fixed_confirmed ? 'confirmed by Finance' : html`<b class="warnc">not confirmed by Finance yet</b>`}` : 'No fixed payments are counted in these dates.'}${B.cut ? html`<br/>Only payments due within ${C.T.fixDays} days (by ${fmtDate(B.cut, true)}) are counted.` : ''}</p>
      ${B.lines.length ? html`<div class="scroll"><table class="tbl fxb"><thead><tr><th>Category</th><th class="r">Payments</th><th class="r">USD</th><th class="r">Share</th><th>What's in it</th></tr></thead>
        <tbody>${B.cats.map(g => { const o = !!open[g.category]; return html`
          <tr class="fxcat" onClick=${() => setOpen({ ...open, [g.category]: !o })} title=${o ? 'Hide the payments' : 'Show the payments'}><td><span class="caret">${o ? '▾' : '▸'}</span> <b>${g.category}</b></td><td class="r">${g.lines.length}</td><td class="r b">${fmt(g.usd)}</td><td class="r muted">${B.total ? Math.round(g.usd / B.total * 1000) / 10 : 0}%</td>
            <td class="small">${g.lines.slice(0, 3).map(f => short(f.description) + ' ' + fmt(f.usd)).join(', ')}${g.lines.length > 3 ? ' + ' + (g.lines.length - 3) + ' more' : ''}</td></tr>
          ${o ? g.lines.map(f => html`<tr class="fxline"><td class="small">${L.dow(f.fdate)} ${fmtDate(f.fdate)}</td><td></td><td class="r">${fmt(f.usd)}</td><td></td><td class="small">${f.description}${f.currency !== 'USD' ? html` <span class="muted">· ${f.currency} ${fmt(f.amount)}</span>` : ''}${f.note ? html` <span class="muted">· ${f.note}</span>` : ''}</td></tr>`) : ''}`; })}</tbody>
        <tfoot><tr><td><b>Total</b></td><td class="r b">${B.lines.length}</td><td class="r b">${fmt(B.total)}</td><td class="r muted">100%</td><td class="small muted">${loans && loans < B.total - 0.5 ? 'Without loan repayments: USD ' + fmt(B.total - loans) : ''}</td></tr></tfoot></table></div>` : ''}
      ${whole && C.T.fixLater > 0.5 ? html`<p class="small muted">Not counted yet: USD ${fmt(C.T.fixLater)} of fixed payments due later in the period (after ${fmtDate(B.cut, true)}). They count once they fall within ${C.T.fixDays} days.</p>` : ''}
      <div class="row-end">${L.canView(c, 'fixed') ? html`<button class="btn" onClick=${() => { onClose(); location.hash = '#fixed'; }}>Open Fixed payments</button>` : ''}<button class="btn primary" onClick=${onClose}>Close</button></div><//>`;
  }
  function DayDialog({ d, onClose, onGo }) {
    useG(); const s = S(); const c = ctx(); const st = s.settings; const C = L.compute(s); const D = L.dayItems(s, d, C); const r = D.row || {}; const links = fixedLinks();
    const moves = L.movementDays(C); const pi = moves.filter(x => x < d).pop(), ni = moves.find(x => x > d); const [busy, setBusy] = useState(false);
    const dl = async () => { setBusy(true); try { if (!window.ExcelJS) await window.CAStore.loadScript('vendor/exceljs-4.4.0.min.js'); await saveXlsx(window.CAExcel.buildDays(window.ExcelJS, s, [D], dayXlOpts(s)), 'Cash_' + d + '.xlsx'); toast('Saved ' + fmtDate(d, true)); } catch (e) { if (!(e && e.code === 'declined')) toast('Not saved: ' + errMsg(e), 'err'); } setBusy(false); };
    const notCounted = D.receipts.filter(x => !x.counted).length + D.fixed.filter(x => !x.counted).length;
    return html`<${Dialog} title=${L.dow(d) + ' ' + fmtDate(d, true)} onClose=${onClose} wide=${true}>
      <div class="daynav"><button class="btn sm" disabled=${!pi} onClick=${() => onGo(pi)}>← ${pi ? fmtDate(pi) : 'Previous'}</button><span class="muted small">Days with receipts or payments</span><button class="btn sm" disabled=${!ni} onClick=${() => onGo(ni)}>${ni ? fmtDate(ni) : 'Next'} →</button></div>
      <div class="daypos">
        <div><span>Opening</span><b>${fmt(r.open)}</b></div><div class="in"><span>+ Receipts</span><b>${fmt(D.tot.rec)}</b></div><div class="out"><span>− Fixed</span><b>${fmt(D.tot.fix)}</b></div><div class="out"><span>− Suppliers</span><b>${fmt(D.tot.pay)}</b></div>
        <div class=${'key' + (r.close < 0 ? ' neg' : '')}><span>= Closing</span><b>${fmt(r.close)}</b></div><div><span>Available to pay</span><b>${r.avail == null ? '—' : fmt(r.avail)}</b></div>
      </div>
      ${D.receipts.length ? html`<h3 class="dayh">Receipts</h3><div class="scroll"><table class="tbl compact"><thead><tr><th>Customer / source</th><th>What for</th><th>Confidence</th><th class="r">Amount</th><th class="r">USD</th></tr></thead><tbody>
        ${D.receipts.map(x => html`<tr class=${x.counted ? '' : 'off'}><td>${x.source || '—'}</td><td>${x.description || ''}</td><td class="small">${x.confidence || 'Likely'}</td><td class="r">${x.currency} ${fmt(x.amount, 2)}</td><td class="r">${fmt(x.usd)}${x.counted ? '' : html`<div><span class="pill">not counted</span></div>`}</td></tr>`)}</tbody></table></div>` : ''}
      ${D.fixed.length ? html`<h3 class="dayh">Fixed payments</h3><div class="scroll"><table class="tbl compact"><thead><tr><th>Category</th><th>Description</th><th class="r">Amount</th><th class="r">USD</th></tr></thead><tbody>
        ${D.fixed.map(x => html`<tr class=${x.counted ? '' : 'off'}><td class="small">${x.category}</td><td>${x.description}${links.byFixed[x.id] ? html`<div class="small muted">pays AP: ${links.byFixed[x.id].name}</div>` : ''}${x.note ? html`<div class="small muted">${x.note}</div>` : ''}</td><td class="r">${x.currency} ${fmt(x.amount, 2)}</td><td class="r">${fmt(x.usd)}${x.counted ? '' : html`<div><span class="pill" title=${D.cut ? 'Due after ' + fmtDate(D.cut, true) + ' — counts once within ' + (L.fixedCutoff(st) || {}).days + ' days' : 'Outside the period'}>not counted yet</span></div>`}</td></tr>`)}</tbody></table></div>` : ''}
      ${D.payments.length ? html`<h3 class="dayh">Supplier payments</h3><div class="scroll"><table class="tbl compact"><thead><tr><th>Supplier</th><th>Responsible</th><th>13-week line</th><th class="r">USD</th></tr></thead><tbody>
        ${D.payments.map(x => html`<tr><td>${x.name}<div class="small muted">${x.supplier_id}${x.note ? ' · ' + x.note : ''}</div></td><td class="small">${deptName(x.dept) || '—'}</td><td class="small">${(s.lineMap[x.line_id] || {}).name || '—'}</td><td class="r">${fmt(x.usd)}</td></tr>`)}</tbody></table></div>` : ''}
      ${!D.receipts.length && !D.fixed.length && !D.payments.length ? html`<p class="muted">Nothing received or paid on this day.</p>` : ''}
      ${notCounted ? html`<p class="small muted">Greyed lines are on this date but not in the balance.</p>` : ''}
      <div class="row-end">${L.can(c, 'export_excel') ? html`<button class="btn primary" disabled=${busy} onClick=${dl}>${busy ? 'Preparing…' : '⬇ Excel for this day'}</button>` : ''}<button class="btn" onClick=${onClose}>Close</button></div><//>`;
  }
  function niceStep(raw) { const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1)))); const f = raw / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; }

  // ------------------------------------------------------------------ pages: Cash available
  function PageCash() {
    useG(); const s = S(); const c = ctx(); const st = s.settings; const C = L.compute(s); const T = C.T; const ss = L.supplierSummary(s);
    const [onlyMoves, setOnlyMoves] = useState(true); const [dlg, setDlg] = useState(false); const [day, setDay] = useState(null); const [busyAll, setBusyAll] = useState(false); const [fxb, setFxb] = useState(null); const [bsi, setBsi] = useState(null);
    const allDays = async () => { setBusyAll(true); try { if (!window.ExcelJS) await window.CAStore.loadScript('vendor/exceljs-4.4.0.min.js'); const days = L.movementDays(C).map(d => L.dayItems(s, d, C)); if (!days.length) { toast('No receipts or payments in the period'); setBusyAll(false); return; }
      const wb = window.CAExcel.buildDays(window.ExcelJS, s, days, dayXlOpts(s)); await saveXlsx(wb, 'Cash_by_day_' + days[0].d + '_to_' + days[days.length - 1].d + '.xlsx'); toast('Saved ' + days.length + ' days'); } catch (e) { if (!(e && e.code === 'declined')) toast('Not saved: ' + errMsg(e), 'err'); } setBusyAll(false); };
    const fixedN = G.data.fixed.length, missing = C.out.fixMissing.length;
    const recU = G.data.receipts.filter(r => r.included !== false); const lastRec = latest(G.data.receipts);
    const depts = [...G.data.departments].sort((a, b) => (a.sort || 0) - (b.sort || 0));
    const rows = onlyMoves ? C.rows.filter((r, i) => r.rec || r.tot || i === 0 || i === C.rows.length - 1 || (C.rows[i + 1] && C.rows[i + 1].rec)) : C.rows;
    const preSet = new Set(C.pre.map(p => p.asAt));
    const notIn = C.out.recOut.length + C.out.fixOut.length + C.out.fixLater.length + C.out.payOut.length;
    return html`<div class="page">
      <header class="pg-head"><div><p class="eyebrow">Cash available · ${fmtDate(T.start || st.period_start, true)} – ${fmtDate(st.period_end, true)}${T.start && T.start !== st.period_start ? ' (from the day after the balance date)' : ''}</p>
        <h1>${T.closing < 0 ? 'Short by ' + usd(-T.closing) + ' on ' + fmtDate(st.period_end) : usd(T.closing) + ' left on ' + fmtDate(st.period_end) + ' after planned payments'}</h1>
        <p class="lede">Lowest point ${usd(T.low)} on ${fmtDate(T.lowDate, true)}${T.negDays ? html` — <b class="neg">below zero on ${T.negDays} day${T.negDays > 1 ? 's' : ''}, first ${fmtDate(T.firstNeg)}</b>` : ''}. Opening balance ${usd(T.opening)}${st.opening_as_at ? ' as at ' + fmtDate(st.opening_as_at, true) : ''}.</p></div>
        <div class="head-act">${L.can(c, 'period') ? html`<label class="btn" title="The Bank status workbook from the Payment Planner — sets the opening balance and its date">⬆ Upload bank status<input type="file" accept=".xlsx,.xlsm" hidden onChange=${e => { e.target.files[0] && readBankStatus(e.target.files[0], setBsi); e.target.value = ''; }} /></label><button class="btn" onClick=${() => setDlg(true)}>Period & opening balance</button>` : ''}${L.can(c, 'export_excel') ? html`<${ExportBtn} />` : ''}</div></header>
      <div class="tiles six">
        <${Tile} label="Opening balance" value=${fmt(T.opening)} sub=${T.asAt ? 'as at ' + fmtDate(T.asAt, true) + (st.opening_note ? ' · ' + st.opening_note.split(' · ')[0] : '') : ''} hint=${st.opening_note || ''} />
        <${Tile} op="+" label="Expected receipts" value=${fmt(T.rec)} sub=${recU.length + ' receipts'} tone="in" />
        <${Tile} op="−" label="Fixed payments" value=${fmt(T.fix)} sub=${(T.fixCut ? 'next ' + T.fixDays + ' days · ' : '') + (st.fixed_confirmed ? 'confirmed by Finance' : 'not confirmed yet')} tone="out" onClick=${() => setFxb({})} hint="Click for the breakdown by category" />
        <${Tile} op="−" label="Supplier payments" value=${fmt(T.pay)} sub=${G.data.payments.length + ' planned'} tone="out" />
        <${Tile} op="=" label=${'Closing ' + fmtDate(st.period_end)} value=${fmt(T.closing)} tone=${T.closing < 0 ? 'bad' : 'key'} />
        <${Tile} label="Lowest balance" value=${fmt(T.low)} sub=${fmtDate(T.lowDate, true)} tone=${T.low < 0 ? 'bad' : ''} />
      </div>
      <${Section} title="Daily closing balance" sub="Green dots are receipts, red dots days with payments. Amounts in USD. Point at a day to see it; click to open what is received and paid that day."
        actions=${L.can(c, 'export_excel') ? html`<button class="btn" disabled=${busyAll} onClick=${allDays}>${busyAll ? 'Preparing…' : '⬇ Payment days (Excel)'}</button>` : ''}>
        <${BalanceChart} rows=${C.rows} low=${T.lowDate} onPick=${setDay} />
      <//>
      <div class="steps">
        <a class="step" href="#fixed"><span class="sn">1</span><div><b>Fixed payments</b> <${Pill} k=${st.fixed_confirmed ? 'ok' : 'warn'}>${st.fixed_confirmed ? 'Confirmed' : 'Finance to confirm'}</${Pill}>
          <p>${fixedN} lines · USD ${fmt(T.fix)} ${fixWin(T)}${T.fixLater ? ' · USD ' + fmt(T.fixLater) + ' due later not counted' : ''}${missing ? ' · ' + missing + ' without a date or amount' : ''}${st.fixed_confirmed ? ' · by ' + whoName(st.fixed_confirmed_by) + ', ' + fmtDate((st.fixed_confirmed_at || '').slice(0, 10)) : ''}</p></div></a>
        <a class="step" href="#receipts"><span class="sn">2</span><div><b>Expected receipts</b> <${Pill}>Commercial</${Pill}><p>${recU.length} receipts · USD ${fmt(T.rec)}${lastRec ? ' · last change ' + whoName(lastRec.updated_by) + ', ' + ago(lastRec.updated_at) : ''}</p></div></a>
        <a class="step" href="#suppliers"><span class="sn">3</span><div><b>Supplier payments</b> <${Pill} k=${L.fixedLock(st) ? 'warn' : 'ok'}>${L.fixedLock(st) ? 'Opens after step 1' : 'Open'}</${Pill}>
          <p>${depts.filter(d => ss.byDept[d.id]).map(d => d.name + ' USD ' + fmt(ss.byDept[d.id].pl)).join(' · ') || 'No lines yet'}</p></div></a>
      </div>
      ${(() => { const pd = L.fixedPaid(s); const dup = G.data.payments.filter(p => pd[p.supplier_id]); return dup.length ? html`<div class="alert warn"><b>Possible double payment:</b> USD ${fmt(dup.reduce((x, p) => x + (+p.amount_usd || 0), 0))} is planned on Supplier payments for suppliers paid through Fixed payments (${[...new Set(dup.map(p => (s.supMap[p.supplier_id] || {}).name))].join(', ')}). <a href="#paid-as-fixed">Review on Suppliers paid as fixed</a>.</div>` : ''; })()}
      ${T.negDays ? html`<div class="alert bad"><b>The balance goes below zero.</b> First on ${fmtDate(T.firstNeg, true)}; lowest ${usd(T.low)} on ${fmtDate(T.lowDate, true)}. Move or reduce supplier payments before that date, or confirm an earlier receipt.</div>` : ''}
      ${(() => { const O = C.out; const n = O.recBefore.length + O.fixBefore.length + O.payBefore.length; return n ? html`<div class="alert info"><b>Taken as already in the opening balance</b> (dated on or before the balance date, ${fmtDate(T.asAt, true)}):
        ${O.recBefore.length ? html` <a href="#receipts">${O.recBefore.length} receipt${O.recBefore.length > 1 ? 's' : ''}</a> USD ${fmt(sum(O.recBefore, 'usd'))};` : ''}
        ${O.fixBefore.length ? html` <a href="#fixed">${O.fixBefore.length} fixed payment${O.fixBefore.length > 1 ? 's' : ''}</a> USD ${fmt(sum(O.fixBefore, 'usd'))};` : ''}
        ${O.payBefore.length ? html` <a href="#suppliers">${O.payBefore.length} supplier payment${O.payBefore.length > 1 ? 's' : ''}</a> USD ${fmt(sum(O.payBefore, 'amount_usd'))};` : ''}${' — if any has not come in or gone out yet, give it a later date so it counts.'}</div>` : ''; })()}
      ${notIn || C.out.fixMissing.length ? html`<div class="alert warn"><b>Not counted in the balance:</b>
        ${C.out.fixMissing.length ? html` ${C.out.fixMissing.length} fixed payment${C.out.fixMissing.length > 1 ? 's' : ''} without a date or amount (${C.out.fixMissing.map(f => f.description).join(', ')});` : ''}
        ${C.out.fixLater.length ? html` ${C.out.fixLater.length} fixed payment${C.out.fixLater.length > 1 ? 's' : ''} due after ${fmtDate(T.fixCut, true)} — beyond the next ${T.fixDays} days — USD ${fmt(T.fixLater)};` : ''}
        ${C.out.fixOut.length ? html` ${C.out.fixOut.length} fixed payment${C.out.fixOut.length > 1 ? 's' : ''} dated outside the period, USD ${fmt(sum(C.out.fixOut, 'usd'))}${C.out.fixOut.length <= 4 ? ' (' + C.out.fixOut.map(f => f.description).join(', ') + ')' : ' (e.g. later loan instalments)'};` : ''}
        ${C.out.recOut.length ? html` receipts outside the period USD ${fmt(sum(C.out.recOut, 'usd'))};` : ''}
        ${C.out.payOut.length ? html` supplier payments outside the period USD ${fmt(sum(C.out.payOut, 'amount_usd'))};` : ''}</div>` : ''}
      <${Section} title="Balance just before each receipt" sub="The closing balance the day before money comes in — what is left to carry each round.">
        <div class="scroll"><table class="tbl"><thead><tr><th>Receipt date</th><th>Balance as at</th><th class="r">Cash before receipt</th><th class="r">Receipts on the day</th><th class="r">Balance after receipts</th><th class="r">Available to pay from ${'+'}${st.pay_lag_days || 0} d</th></tr></thead>
        <tbody>${C.pre.map(p => html`<tr><td>${fmtDate(p.d, true)}</td><td>${fmtDate(p.asAt, true)}</td><td class=${'r' + (p.before < 0 ? ' neg' : '')}>${fmt(p.before)}</td><td class="r">${fmt(p.rec)}</td><td class="r">${fmt(p.after)}</td><td class=${'r' + ((C.availOn(L.addDays(p.d, +st.pay_lag_days || 0)) || 0) < 0 ? ' neg' : '')}>${fmt(C.availOn(L.addDays(p.d, +st.pay_lag_days || 0)))}</td></tr>`)}
        ${!C.pre.length ? html`<tr><td colspan="6" class="empty">No receipts in the period.</td></tr>` : ''}</tbody></table></div>
      <//>
      <${Section} title="Daily cash balance" sub=${'Orange rows are the day before a receipt. "Available" = the most that can still be paid that day without the balance going below zero later.'}
        actions=${html`<label class="chk"><input type="checkbox" checked=${onlyMoves} onChange=${e => setOnlyMoves(e.target.checked)} /> Only days with movements</label>`}>
        <div class="scroll"><table class="tbl daily"><thead><tr><th>Date</th><th>Day</th><th class="r">Opening</th><th class="r">Receipts</th><th class="r">Fixed</th><th class="r">Suppliers</th><th class="r">Total payments</th><th class="r">Net</th><th class="r">Closing</th><th class="r">Available</th></tr></thead>
        <tbody>${rows.map(r => html`<tr class=${(preSet.has(r.d) ? 'pre ' : '') + (r.d === T.lowDate ? 'low ' : '') + (r.close < 0 ? 'negrow' : '')}><td>${r.rec || r.tot ? html`<button class="lnk daylink" onClick=${() => setDay(r.d)} title="What is received and paid this day">${fmtDate(r.d, true)}</button>` : fmtDate(r.d, true)}</td><td>${L.dow(r.d)}</td><td class="r">${fmt(r.open)}</td><td class="r">${r.rec ? fmt(r.rec) : ''}</td><td class="r">${r.fix ? fmt(r.fix) : ''}</td><td class="r">${r.pay ? fmt(r.pay) : ''}</td><td class="r">${r.tot ? fmt(r.tot) : ''}</td><td class="r">${r.net ? fmt(r.net) : ''}</td><td class="r b">${fmt(r.close)}</td><td class=${'r' + (r.avail < 0 ? ' neg' : '')}>${fmt(r.avail)}</td></tr>`)}</tbody>
        <tfoot><tr><td colspan="2">Total</td><td class="r">${fmt(T.opening)}</td><td class="r">${fmt(T.rec)}</td><td class="r">${fmt(T.fix)}</td><td class="r">${fmt(T.pay)}</td><td class="r">${fmt(T.fix + T.pay)}</td><td class="r">${fmt(T.rec - T.fix - T.pay)}</td><td class="r b">${fmt(T.closing)}</td><td></td></tr></tfoot></table></div>
      <//>
      ${dlg ? html`<${PeriodDialog} onClose=${() => setDlg(false)} />` : ''}
      ${day ? html`<${DayDialog} d=${day} onClose=${() => setDay(null)} onGo=${setDay} />` : ''}
      ${fxb ? html`<${FixedBreakdown} ...${fxb} onClose=${() => setFxb(null)} />` : ''}
      ${bsi ? html`<${BankStatusImport} imp=${bsi} onClose=${() => setBsi(null)} />` : ''}
    </div>`;
  }
  const sum = (a, k) => a.reduce((x, r) => x + (+r[k] || 0), 0);
  const fixWin = T => T.fixCut ? 'due by ' + fmtDate(T.fixCut) + ' (next ' + T.fixDays + ' days)' : 'in the period';
  let fmVer = -1, fmCache = null;
  function fixedLinks() {   // fixed payment ↔ supplier in the payables list (fixed_master.supplier_id), so nothing is allocated twice
    if (fmVer === G.ver && fmCache) return fmCache; const s = S(); const byFixed = {}, bySupplier = {}; const mm = {}; G.data.fixed_master.forEach(m => { mm[m.id] = m; });
    G.data.fixed.forEach(f => { const m = mm[f.master_id]; const sp = m && m.active !== false && m.supplier_id && s.supMap[m.supplier_id]; if (!sp) return; byFixed[f.id] = sp; const base = m.description;
      const fc = L.fixedCutoff(s.settings); if (L.isISO(f.fdate) && f.fdate >= s.settings.period_start && f.fdate <= s.settings.period_end && (!fc || f.fdate <= fc.cut)) { const b = bySupplier[sp.id] || (bySupplier[sp.id] = { usd: 0, items: new Set() }); b.usd += L.usdOf(f.amount, f.currency, s.settings); b.items.add(base); } });
    G.data.fixed_master.forEach(m => { const sp = m.active !== false && m.supplier_id && s.supMap[m.supplier_id]; if (sp) byFixed[m.id] = sp; });
    fmCache = { byFixed, bySupplier }; fmVer = G.ver; return fmCache;
  }
  const latest = arr => arr.reduce((a, r) => (!a || (r.updated_at || '') > (a.updated_at || '') ? r : a), null);
  function ago(iso) { if (!iso) return ''; const m = Math.round((Date.now() - new Date(iso)) / 60000); if (m < 1) return 'just now'; if (m < 60) return m + ' min ago'; const h = Math.round(m / 60); if (h < 24) return h + ' h ago'; return fmtDate(iso.slice(0, 10), true); }

  // the Payment Planner's Bank status workbook → the opening balance and its date (Finance, 'period' action)
  const BAL_OPTS = [
    { k: 'bookAvail', label: 'Cash book available', hint: 'BC cash book less funds on hold. Recommended: payments already made but not yet presented are taken off.' },
    { k: 'bankAvail', label: 'Bank available', hint: 'Bank statements less funds on hold. Ignores payments not yet presented and receipts not yet realised.' },
    { k: 'bookActual', label: 'Cash book actual', hint: 'BC cash book, including funds on hold.' },
    { k: 'bankActual', label: 'Bank actual', hint: 'Bank statements, including funds on hold.' }];
  async function readBankStatus(file, set) {
    try { if (!window.XLSX) await window.CAStore.loadScript('vendor/xlsx-0.18.5.core.min.js'); const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const P = L.parseBankStatus(window.XLSX, wb); if (!P.accounts.length) throw new Error(P.warnings.join(' ') || 'No bank accounts found'); set({ file: file.name, P }); }
    catch (e) { toast('Could not read the bank status: ' + errMsg(e), 'err'); }
  }
  function BankStatusImport({ imp, onClose }) {
    useG(); const s = S(); const st = s.settings; const P = imp.P; const T0 = L.compute(s).T;
    const [f, setF] = useState({ k: 'bookAvail', asAt: P.asAt || L.localToday() }); const [showAcc, setShowAcc] = useState(false); const [busy, setBusy] = useState(false);
    const opt = BAL_OPTS.find(o => o.k === f.k); const bal = Math.round(P.tot[f.k] * 100) / 100;
    const ok = L.isISO(f.asAt) && isFinite(bal);
    const S2 = { ...s, settings: { ...st, opening_balance: bal, opening_as_at: f.asAt } }; const C2 = L.compute(S2); const T2 = C2.T; const O = C2.out;
    const nb = O.recBefore.length + O.fixBefore.length + O.payBefore.length;
    const rateDiff = P.rate && Math.abs(P.rate - (+st.fx_lkr || 0)) > 0.0001;
    const dl = (now, was, goodUp) => Math.abs(now - was) > 0.5 ? html` <span class=${(now > was) === goodUp ? 'dlt-good' : 'dlt-bad'}>${now > was ? '▲' : '▼'} ${fmt(Math.abs(now - was))}</span>` : '';
    const apply = async () => { setBusy(true);
      const okk = await setSettings({ opening_balance: bal, opening_as_at: f.asAt, opening_note: opt.label + ' · ' + imp.file }, 'opening balance from bank status');
      setBusy(false); if (okk) { toast('Opening balance USD ' + fmt(bal) + ' as at ' + fmtDate(f.asAt, true) + ' — saved for everyone'); onClose(); } };
    const tb = P.tot;
    return html`<${Dialog} title=${'Bank status — ' + imp.file} onClose=${onClose} wide=${true}>
      <p>${P.accounts.length} bank accounts (${Object.entries(tb.byCur).map(([c, b]) => b.n + ' ' + c).join(', ')})${P.asAt ? ' · as at ' + fmtDate(P.asAt, true) : ''}${P.rate ? ' · LKR at ' + fmt(P.rate, 2) : ''}. Amounts in USD.</p>
      ${P.warnings.length ? html`<div class="alert warn">${P.warnings.join(' ')}</div>` : ''}
      ${rateDiff ? html`<p class="small muted">The file converts LKR at ${fmt(P.rate, 2)}; the app uses ${fmt(+st.fx_lkr, 2)}. The balance is taken at the file's rate.</p>` : ''}
      <table class="tbl compact bsopt"><thead><tr><th>Use as the opening balance</th><th class="r">Cash book (BC)</th><th class="r">Bank statements</th></tr></thead><tbody>
        <tr><td>Actual balance — all accounts</td>${['bookActual', 'bankActual'].map(k => html`<td class="r"><label class=${'pick' + (f.k === k ? ' on' : '')}><input type="radio" name="bsk" checked=${f.k === k} onChange=${() => setF({ ...f, k })} /> ${fmt(tb[k])}</label></td>`)}</tr>
        <tr><td class="muted">Less funds on hold (net of overdraft limits)</td><td class="r muted">${fmt(-tb.hold)}</td><td class="r muted">${fmt(-tb.hold)}</td></tr>
        <tr class="b"><td>Available balance</td>${['bookAvail', 'bankAvail'].map(k => html`<td class="r"><label class=${'pick' + (f.k === k ? ' on' : '')}><input type="radio" name="bsk" checked=${f.k === k} onChange=${() => setF({ ...f, k })} /> ${fmt(tb[k])}</label></td>`)}</tr>
      </tbody></table>
      <p class="small muted">${opt.label}: ${opt.hint}</p>
      <div class="form2"><label>Balance as at<input type="date" value=${f.asAt} onChange=${e => setF({ ...f, asAt: e.target.value })} /></label>
        <div class="bs-eff"><b>Opening balance</b> USD ${fmt(bal)} as at ${L.isISO(f.asAt) ? fmtDate(f.asAt, true) : '—'}<br/><span class="muted">now USD ${fmt(T0.opening)}${st.opening_as_at ? ' as at ' + fmtDate(st.opening_as_at, true) : ''}</span></div></div>
      ${ok ? html`<div class="chk-box ok mt">The projection will start on <b>${fmtDate(T2.start, true)}</b>: receipts and payments dated after ${fmtDate(f.asAt, true)} are added to the balance.
        Closing ${fmtDate(st.period_end)} USD ${fmt(T2.closing)}${dl(T2.closing, T0.closing, true)} · lowest USD ${fmt(T2.low)} on ${fmtDate(T2.lowDate, true)}${dl(T2.low, T0.low, true)}.</div>
        ${nb ? html`<div class="alert warn mt"><b>Dated on or before ${fmtDate(f.asAt, true)} — taken as already in the bank balance, so no longer counted:</b>
          ${O.recBefore.length ? html` ${O.recBefore.length} receipt${O.recBefore.length > 1 ? 's' : ''} USD ${fmt(sum(O.recBefore, 'usd'))};` : ''}
          ${O.fixBefore.length ? html` ${O.fixBefore.length} fixed payment${O.fixBefore.length > 1 ? 's' : ''} USD ${fmt(sum(O.fixBefore, 'usd'))};` : ''}
          ${O.payBefore.length ? html` ${O.payBefore.length} supplier payment${O.payBefore.length > 1 ? 's' : ''} USD ${fmt(sum(O.payBefore, 'amount_usd'))};` : ''}${' — if any of them has not come in or gone out yet, give it a later date.'}</div>` : ''}` : ''}
      <p class="mt"><button class="lnk" onClick=${() => setShowAcc(!showAcc)}>${showAcc ? 'Hide' : 'Show'} the ${P.accounts.length} accounts</button></p>
      ${showAcc ? html`<div class="scroll"><table class="tbl compact"><thead><tr><th>Bank</th><th>Account</th><th>Cur.</th><th class="r">Cash book</th><th class="r">Bank statement</th><th class="r">On hold</th><th class="r">Book available (USD)</th><th>Statement as at</th><th>Status</th></tr></thead><tbody>
        ${P.accounts.map(a => html`<tr><td>${a.bank}</td><td>${a.account}${a.note ? html`<div class="small muted">${a.note}</div>` : ''}</td><td>${a.currency}</td><td class="r">${fmt(a.book, 2)}</td><td class="r">${a.stmt == null ? html`<span class="muted">no statement</span>` : fmt(a.stmt, 2)}</td><td class="r">${a.hold ? fmt(a.hold, 2) : ''}</td><td class="r">${fmt(a.book_usd - a.hold_usd)}</td><td>${a.stmt_as_at}</td><td>${a.status}</td></tr>`)}</tbody></table></div>` : ''}
      <div class="row-end"><button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${!ok || busy} onClick=${apply}>${busy ? 'Saving…' : 'Update the opening balance'}</button></div>
    <//>`;
  }

  function PeriodDialog({ onClose }) {
    const st = S().settings; const [f, setF] = useState({ ...st, extra: (st.extra_pay_dates || []).join(', ') });
    const up = (k, v) => setF({ ...f, [k]: v });
    const ok = L.isISO(f.period_start) && L.isISO(f.period_end) && f.period_start <= f.period_end && L.daysBetween(f.period_start, f.period_end) <= 400;
    return html`<${Dialog} title="Period, opening balance and FX rate" onClose=${onClose}>
      <div class="form2">
        <label>Period start<input type="date" value=${f.period_start || ''} onChange=${e => up('period_start', e.target.value)} /></label>
        <label>Period end<input type="date" value=${f.period_end || ''} onChange=${e => up('period_end', e.target.value)} /></label>
        <label>Opening bank balance (USD)<input inputmode="decimal" value=${f.opening_balance ?? ''} onInput=${e => up('opening_balance', e.target.value)} /></label>
        <label>Balance as at<input type="date" value=${f.opening_as_at || ''} onChange=${e => up('opening_as_at', e.target.value)} /><small class="muted">The projection starts the next day. Or use ⬆ Upload bank status on Cash available.</small></label>
        <label>LKR per USD<input inputmode="decimal" value=${f.fx_lkr ?? ''} onInput=${e => up('fx_lkr', e.target.value)} /></label>
        <label>Pay suppliers this many days after a receipt<input inputmode="numeric" value=${f.pay_lag_days ?? 2} onInput=${e => up('pay_lag_days', e.target.value)} /></label>
        <label>Count fixed payments due in the next … days (0 = the whole period)<input inputmode="numeric" name="fixed_horizon_days" value=${f.fixed_horizon_days ?? 30} onInput=${e => up('fixed_horizon_days', e.target.value)} /></label>
        <label class="span2">Extra payment dates (comma-separated, yyyy-mm-dd)<input value=${f.extra} onInput=${e => up('extra', e.target.value)} placeholder="2026-12-10, 2027-01-20" /></label>
        <label class="chk span2"><input type="checkbox" checked=${f.require_fixed_first !== false} onChange=${e => up('require_fixed_first', e.target.checked)} /> Departments plan supplier payments only after Finance confirms the fixed payments</label>
      </div>
      ${!ok ? html`<p class="neg">Pick a start and end date (up to about 13 months).</p>` : ''}
      <div class="row-end"><button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${!ok} onClick=${async () => {
        const extra = f.extra.split(/[,\s]+/).filter(L.isISO);
        const ob = L.parseNum(f.opening_balance) || 0, oa = f.opening_as_at || null; const handNote = (Math.abs(ob - (+st.opening_balance || 0)) > 0.004 || oa !== (st.opening_as_at || null)) ? 'Entered by hand' : (st.opening_note || null);
        const okk = await setSettings({ period_start: f.period_start, period_end: f.period_end, opening_balance: ob, opening_as_at: oa, opening_note: handNote, fx_lkr: L.parseNum(f.fx_lkr) || st.fx_lkr, pay_lag_days: Math.max(0, Math.round(L.parseNum(f.pay_lag_days) || 0)), require_fixed_first: f.require_fixed_first !== false, extra_pay_dates: [...new Set(extra)].sort(), fixed_horizon_days: Math.min(400, Math.max(0, Math.round(L.parseNum(f.fixed_horizon_days) ?? 30))) }, 'period / opening balance');
        if (okk) { toast('Saved for everyone'); onClose(); }
      }}>Save</button></div>
    <//>`;
  }

  async function saveXlsx(wb, name) {
    const buf = await wb.xlsx.writeBuffer(); const dl = G.mode === 'artifact' ? await window.claude.use('downloads') : null;
    if (dl) { await dl.save({ filename: name, data: new Blob([buf]) }); return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }
  function ExportBtn() {
    const [busy, setBusy] = useState(false);
    return html`<button class="btn" disabled=${busy} onClick=${async () => {
      setBusy(true);
      try {
        if (!window.ExcelJS) await window.CAStore.loadScript('vendor/exceljs-4.4.0.min.js');
        const s = S(); const wb = window.CAExcel.build(window.ExcelJS, s, L.compute(s), { deptName, lineName: id => (s.lineMap[id] || {}).name || id });
        const buf = await wb.xlsx.writeBuffer(); const name = 'Cash_availability_' + new Date().toISOString().slice(0, 10) + '.xlsx';
        const dl = G.mode === 'artifact' ? await window.claude.use('downloads') : null;
        if (dl) { await dl.save({ filename: name, data: new Blob([buf]) }); }
        else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); }
      } catch (e) { if (!(e && e.code === 'declined')) toast('Excel not saved: ' + errMsg(e), 'err'); }
      setBusy(false);
    }}>${busy ? 'Preparing…' : '⬇ Excel workbook'}</button>`;
  }

  // ------------------------------------------------------------------ pages: Fixed payments

  // ---------- header menus: sort and filter on every column (Excel-style) ----------
  // cols: [{ k, label, type: 'text' (default, value list + search) | 'num' (from/to) | 'date' (from/to), get(row), sortBy?(row), cls?, none? }]
  const VIEWS = {};   // per table, kept while the app is open
  function useView(key) { const [v, setV] = useState(() => VIEWS[key] || { sort: null, f: {} }); return [v, nv => { VIEWS[key] = nv; setV(nv); }]; }
  const BLANK = '(blank)';
  const cellText = (c, r) => { const x = c.get(r); return x === null || x === undefined || x === '' ? BLANK : String(x); };
  const numOf = s => { if (s === null || s === undefined || s === '') return null; const n = L.parseNum(s); return n === null || isNaN(n) ? null : n; };
  const isOn = (c, f) => !!f && (c.type === 'num' ? numOf(f.min) !== null || numOf(f.max) !== null : c.type === 'date' ? !!(f.from || f.to) : !!(f.q || (f.ex && f.ex.length)));
  function passes(c, f, r) {
    if (!isOn(c, f)) return true; const x = c.get(r);
    if (c.type === 'num') { const n = x === null || x === undefined || x === '' ? NaN : +x; if (isNaN(n)) return false; const mn = numOf(f.min), mx = numOf(f.max); return (mn === null || n >= mn - 1e-9) && (mx === null || n <= mx + 1e-9); }
    if (c.type === 'date') { if (!L.isISO(x)) return false; return (!f.from || x >= f.from) && (!f.to || x <= f.to); }
    const t = cellText(c, r); if (f.q && !t.toLowerCase().includes(f.q.toLowerCase())) return false; return !(f.ex && f.ex.includes(t));
  }
  function viewRows(rows, cols, v) {
    let out = rows.filter(r => cols.every(c => c.none || passes(c, v.f[c.k], r)));
    const c = v.sort && cols.find(x => x.k === v.sort.k);
    if (c) { const key = c.sortBy || c.get; const d = v.sort.dir; const empty = x => x === null || x === undefined || x === '' || (c.type === 'num' && isNaN(+x));
      out = out.map((r, i) => [r, i, key(r)]).sort((a, b) => { const ea = empty(a[2]), eb = empty(b[2]); if (ea || eb) return ea === eb ? a[1] - b[1] : ea ? 1 : -1;
        const r = c.type === 'num' ? (+a[2]) - (+b[2]) : String(a[2]).localeCompare(String(b[2]), undefined, { numeric: true, sensitivity: 'base' }); return r ? r * d : a[1] - b[1]; }).map(x => x[0]); }
    return out;
  }
  function ColHead({ c, rows, v, setV }) {
    const [open, setOpen] = useState(null); const ref = useRef(null);
    const f = v.f[c.k] || {}; const on = isOn(c, v.f[c.k]); const sorted = v.sort && v.sort.k === c.k ? v.sort.dir : 0;
    useEffect(() => {
      if (!open) return;
      const inMenu = t => t && t.closest && t.closest('.colmenu');
      const down = e => { if (!inMenu(e.target) && !(ref.current && ref.current.contains(e.target))) setOpen(null); };
      const key = e => { if (e.key === 'Escape') setOpen(null); };
      const sc = e => { if (inMenu(e.target)) return; const r = ref.current && ref.current.getBoundingClientRect();   // follow the header (the page may move as rows are filtered)
        if (!r || r.bottom < 0 || r.top > window.innerHeight) { setOpen(null); return; } setOpen(o => o && { left: Math.max(8, Math.min(r.left, window.innerWidth - 272)), top: Math.min(r.bottom + 4, window.innerHeight - 120) }); };
      document.addEventListener('mousedown', down); document.addEventListener('keydown', key); window.addEventListener('scroll', sc, true); window.addEventListener('resize', sc);
      return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); window.removeEventListener('scroll', sc, true); window.removeEventListener('resize', sc); };
    }, [open]);
    const setF = nf => setV({ ...v, f: { ...v.f, [c.k]: nf } });
    const setSort = dir => setV({ ...v, sort: dir ? { k: c.k, dir } : null });
    const toggle = () => { if (open) { setOpen(null); return; } const r = ref.current.getBoundingClientRect(); setOpen({ left: Math.max(8, Math.min(r.left, window.innerWidth - 272)), top: Math.min(r.bottom + 4, window.innerHeight - 120) }); };
    const words = c.type === 'num' ? ['Smallest to largest', 'Largest to smallest'] : c.type === 'date' ? ['Oldest to newest', 'Newest to oldest'] : ['A to Z', 'Z to A'];
    let list = [];
    if (open && c.type !== 'num' && c.type !== 'date') { const all = [...new Set(rows.map(r => cellText(c, r)))].sort((a, b) => a === BLANK ? 1 : b === BLANK ? -1 : a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })); list = all.filter(t => !f.q || t.toLowerCase().includes(f.q.toLowerCase())).slice(0, 400); }
    const ex = f.ex || []; const allOn = !list.some(t => ex.includes(t));
    return html`<th class=${(c.cls || '') + ' colh-th'} ref=${ref} aria-sort=${sorted === 1 ? 'ascending' : sorted === -1 ? 'descending' : 'none'}>
      <button class=${'colh' + (on ? ' on' : '') + (sorted ? ' sorted' : '')} onClick=${toggle} aria-haspopup="dialog" aria-expanded=${open ? 'true' : 'false'} title=${'Sort or filter ' + c.label}>${c.label}<span class="ci" aria-hidden="true">${sorted === 1 ? '↑' : sorted === -1 ? '↓' : ''}${on ? html`<svg class="fi" viewBox="0 0 24 24" width="11" height="11"><path d="M3 5h18l-7 8v6l-4-2v-4z" fill="currentColor" /></svg>` : ''}</span><span class="dd" aria-hidden="true">▾</span></button>
      ${open ? html`<div class="colmenu" style=${'left:' + open.left + 'px;top:' + open.top + 'px'} role="dialog" aria-label=${'Sort and filter ' + c.label}>
        <button class=${'mi' + (sorted === 1 ? ' cur' : '')} onClick=${() => setSort(1)}>↑ ${words[0]}</button>
        <button class=${'mi' + (sorted === -1 ? ' cur' : '')} onClick=${() => setSort(-1)}>↓ ${words[1]}</button>
        ${sorted ? html`<button class="mi" onClick=${() => setSort(0)}>Clear sort</button>` : ''}
        <div class="msep"></div>
        ${c.type === 'num' ? html`<div class="mrow"><label>From<input inputmode="decimal" value=${f.min ?? ''} onInput=${e => setF({ ...f, min: e.target.value })} /></label><label>To<input inputmode="decimal" value=${f.max ?? ''} onInput=${e => setF({ ...f, max: e.target.value })} /></label></div>`
          : c.type === 'date' ? html`<div class="mrow"><label>From<input type="date" value=${f.from || ''} onChange=${e => setF({ ...f, from: e.target.value || null })} /></label><label>To<input type="date" value=${f.to || ''} onChange=${e => setF({ ...f, to: e.target.value || null })} /></label></div>`
          : html`<input class="msearch" placeholder="Search" aria-label=${'Search ' + c.label} value=${f.q || ''} onInput=${e => setF({ ...f, q: e.target.value })} />
            <div class="mlist">${list.length ? html`<label class="chk"><input type="checkbox" checked=${allOn} onChange=${e => setF({ ...f, ex: e.target.checked ? ex.filter(t => !list.includes(t)) : [...new Set([...ex, ...list])] })} /> <b>Select all</b></label>` : html`<span class="muted small">No values</span>`}
              ${list.map(t => html`<label class="chk"><input type="checkbox" checked=${!ex.includes(t)} onChange=${e => setF({ ...f, ex: e.target.checked ? ex.filter(x => x !== t) : [...ex, t] })} /> <span>${t}</span></label>`)}</div>`}
        ${on ? html`<button class="mi" onClick=${() => setF(null)}>Clear filter</button>` : ''}
      </div>` : ''}</th>`;
  }
  const HeadRow = ({ cols, rows, v, setV }) => html`<tr>${cols.map(c => c.none ? html`<th class=${c.cls || ''}>${c.label || ''}</th>` : html`<${ColHead} key=${c.k} c=${c} rows=${rows} v=${v} setV=${setV} />`)}</tr>`;
  function ViewBar({ cols, v, setV, shown, total }) {
    const act = cols.filter(c => !c.none && isOn(c, v.f[c.k])); const sc = v.sort && cols.find(c => c.k === v.sort.k);
    if (!act.length && !sc) return '';
    return html`<div class="viewbar">${act.length ? html`<span><b>Filtered</b> by ${act.map(c => c.label).join(', ')} — ${shown} of ${total} rows</span>` : ''}${sc ? html`<span><b>Sorted</b> by ${sc.label} ${v.sort.dir > 0 ? '↑' : '↓'}</span>` : ''}<button class="lnk" onClick=${() => setV({ sort: null, f: {} })}>Clear all</button></div>`;
  }
  function PageFixed() {
    useG(); const s = S(); const c = ctx(); const st = s.settings; const block = L.fixedBlock(c, s); const ed = !block;
    const [fxb, setFxb] = useState(null); const [gday, setGday] = useState(null); const snap = useRef(null); const [, setSnapN] = useState(0);
    const canConfirm = L.can(c, 'fixed_confirm'); const [showMaster, setShowMaster] = useState(false); const [imp, setImp] = useState(null); const [loan, setLoan] = useState(null); const [allDates, setAllDates] = useState(false); const [dlOpen, setDlOpen] = useState(false); const links = fixedLinks();
    const readList = async file => {
      try { if (!window.XLSX) await window.CAStore.loadScript('vendor/xlsx-0.18.5.core.min.js'); const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array' });
        const LS = L.parseLoanSchedule(window.XLSX, wb); if (LS.rows.length) { setLoan({ file: file.name, P: LS }); return; }
        const P = L.parseFixedList(window.XLSX, wb);
        if (!P.items.length) throw new Error(P.warnings.join(' ') || 'No fixed payments found'); setImp({ file: file.name, P }); }
      catch (e) { toast('Could not read the list: ' + errMsg(e), 'err'); }
    };
    const allRows = [...G.data.fixed].sort((a, b) => (a.fdate || '9999') < (b.fdate || '9999') ? -1 : (a.fdate || '9999') > (b.fdate || '9999') ? 1 : (a.description || '').localeCompare(b.description || ''));
    const outside = f => L.isISO(f.fdate) && (f.fdate < st.period_start || f.fdate > st.period_end);
    const hidden = allRows.filter(outside); const rows = allDates ? allRows : allRows.filter(f => !outside(f));
    const C = L.compute(s); if (!snap.current) snap.current = cashSnap(s, C); const byCat = {}; rows.filter(f => !outside(f)).forEach(f => { const u = L.usdOf(f.amount, f.currency, st); byCat[f.category || 'Other fixed'] = (byCat[f.category || 'Other fixed'] || 0) + u; });
    const missing = allRows.filter(f => !L.isISO(f.fdate) || !(+f.amount));
    const upd = (f, k, v) => save('fixed', { ...f, [k]: v }, 'fixed: ' + (f.description || '') + ' ' + k);
    const FCOLS = [
      { k: 'fdate', label: 'Date', type: 'date', get: f => f.fdate },
      { k: 'category', label: 'Category', get: f => f.category || 'Other fixed' },
      { k: 'description', label: 'Description', get: f => f.description },
      { k: 'currency', label: 'Cur.', get: f => f.currency || 'USD' },
      { k: 'amount', label: 'Amount', type: 'num', cls: 'r', get: f => +f.amount ? +f.amount : null },
      { k: 'usd', label: 'USD', type: 'num', cls: 'r', get: f => +f.amount ? L.usdOf(f.amount, f.currency, st) : null },
      { k: 'note', label: 'Note', get: f => f.note },
      { k: 'changed', label: 'Last change', get: f => f.updated_at ? whoName(f.updated_by) : null, sortBy: f => f.updated_at || null },
      { k: '_x', none: true }];
    const [fv, setFv] = useView('fixed'); const shown = viewRows(rows, FCOLS, fv);
    const add = () => save('fixed', { id: L.uid('f'), fdate: null, category: 'Other fixed', description: 'New fixed payment', currency: 'LKR', amount: null, note: null, master_id: null }, 'fixed: added');
    const cats = [...new Set([...L.FIXED_CATEGORIES, ...rows.map(r => r.category).filter(Boolean)])];
    return html`<div class="page">
      <header class="pg-head"><div><p class="eyebrow">Step 1 · Finance</p><h1>Fixed payments</h1><p class="lede">Finance picks the fixed payments first — loan repayments, salaries, statutory and other committed payments. Once confirmed, the departments plan their supplier payments with the cash that is left.</p></div></header>
      <div class=${'banner ' + (st.fixed_confirmed ? 'ok' : 'warn')}>
        ${st.fixed_confirmed ? html`<div><b>Confirmed</b> by ${whoName(st.fixed_confirmed_by)} on ${fmtDate((st.fixed_confirmed_at || '').slice(0, 10), true)}. Supplier payments are open for the departments.</div>${canConfirm ? html`<button class="btn" onClick=${() => confirmBox('Reopen the fixed payments? Departments can still see their plans, but new supplier payments wait until you confirm again' + (st.require_fixed_first !== false ? '.' : ' (the wait is switched off in Period settings).'), () => setSettings({ fixed_confirmed: false, fixed_confirmed_by: null, fixed_confirmed_at: null }, 'fixed payments reopened'))}>Reopen</button>` : ''}`
        : html`<div><b>Not confirmed yet.</b> ${st.require_fixed_first !== false ? 'Departments can plan supplier payments once Finance confirms this list.' : 'Departments can already plan (the wait is switched off).'} ${missing.length ? missing.length + ' line' + (missing.length > 1 ? 's have' : ' has') + ' no date or amount yet.' : ''}</div>${canConfirm ? html`<button class="btn primary" onClick=${() => confirmBox(missing.length ? missing.length + ' fixed payment(s) still have no date or amount and will not count in the balance. Confirm anyway?' : 'Confirm the fixed payments and open supplier payments for the departments?', () => setSettings({ fixed_confirmed: true, fixed_confirmed_by: actorId(), fixed_confirmed_at: new Date().toISOString() }, 'fixed payments confirmed'))}>Confirm fixed payments</button>` : ''}`}
      </div>
      <${CashGlance} base=${snap.current} onReset=${() => { snap.current = cashSnap(S(), L.compute(S())); setSnapN(n => n + 1); }} onPick=${setGday} />
      ${gday ? html`<${DayDialog} d=${gday} onClose=${() => setGday(null)} onGo=${setGday} />` : ''}
      <div class="tiles four">
        <${Tile} label=${C.T.fixCut ? 'Counted — next ' + C.T.fixDays + ' days' : 'In the period'} value=${fmt(C.T.fix)} sub=${rows.filter(f => L.isISO(f.fdate) && f.fdate >= st.period_start && f.fdate <= st.period_end && (!C.T.fixCut || f.fdate <= C.T.fixCut) && +f.amount).length + ' payments' + (C.T.fixCut ? ' due by ' + fmtDate(C.T.fixCut) : '')} tone="out" onClick=${() => setFxb({})} hint="Click for the breakdown by category" />
        ${fxb ? html`<${FixedBreakdown} ...${fxb} onClose=${() => setFxb(null)} />` : ''}
        <${Tile} label="Due later — not counted" value=${fmt(C.T.fixLater)} sub=${(C.T.fixCut ? 'in the period after ' + fmtDate(C.T.fixCut) : 'in the period') + (hidden.length ? ' · ' + hidden.length + ' lines outside the period' : '')} />
        <${Tile} label="Date or amount needed" value=${missing.length} tone=${missing.length ? 'warnt' : ''} />
        <${Tile} label="Largest category" value=${Object.keys(byCat).sort((a, b) => byCat[b] - byCat[a])[0] || '—'} sub=${Object.keys(byCat).length ? 'USD ' + fmt(Math.max(...Object.values(byCat))) : ''} />
      </div>
      <${Section} title="Fixed payments in the period" sub=${(C.T.fixCut ? 'Only payments due by ' + fmtDate(C.T.fixCut, true) + ' (the next ' + C.T.fixDays + ' days) count in the cash balance; later ones are greyed out and count once they come within ' + C.T.fixDays + ' days. ' : '') + (block ? 'You can view this list (' + block + ').' : 'Yellow cells still need a date or an amount. Amounts in LKR convert at ' + fmt(st.fx_lkr, 2) + ' per USD.')}
        actions=${html`${ed ? html`<label class="btn" title="The fixed payment list, or a loan repayment schedule (e.g. DFCC debt service)">⬆ Upload fixed list / loan schedule<input type="file" accept=".xlsx,.xlsm" hidden onChange=${e => { e.target.files[0] && readList(e.target.files[0]); e.target.value = ''; }} /></label><button class="btn" onClick=${add}>+ Add a line</button>` : ''}<button class="btn" onClick=${() => setShowMaster(!showMaster)}>${showMaster ? 'Hide' : 'Recurring list'}</button>${L.can(c, 'export_excel') ? html`<button class="btn" onClick=${() => setDlOpen(true)}>⬇ Download</button>` : ''}`}>
        <${ViewBar} cols=${FCOLS} v=${fv} setV=${setFv} shown=${shown.length} total=${rows.length} />
        <div class="scroll"><table class="tbl edit"><thead><${HeadRow} cols=${FCOLS} rows=${rows} v=${fv} setV=${setFv} /></thead><tbody>
          ${shown.map(f => { const later = C.T.fixCut && L.isISO(f.fdate) && f.fdate > C.T.fixCut && f.fdate <= st.period_end; const inOpen = L.isISO(f.fdate) && f.fdate >= st.period_start && f.fdate < C.T.start; return html`<tr key=${f.id} data-id=${f.id} class=${later || inOpen || outside(f) ? 'off' : ''}>
            <td class=${!L.isISO(f.fdate) ? 'need' : ''}><${DateIn} value=${f.fdate} disabled=${!ed} onCommit=${v => upd(f, 'fdate', v)} /></td>
            <td><${Sel} value=${f.category || 'Other fixed'} options=${cats} disabled=${!ed} onChange=${v => upd(f, 'category', v)} /></td>
            <td><${Txt} value=${f.description} disabled=${!ed} onCommit=${v => upd(f, 'description', v)} cls="wide" />${links.byFixed[f.id] ? html`<div><a class="pill warn" href="#paid-as-fixed" title=${'Pays ' + links.byFixed[f.id].name + ' (' + links.byFixed[f.id].id + ') in the payables list, outstanding USD ' + fmt(links.byFixed[f.id].total_usd) + '. That supplier is kept off Supplier payments — see Suppliers paid as fixed.'}>pays AP: ${links.byFixed[f.id].name}</a></div>` : ''}</td>
            <td><${Sel} value=${f.currency || 'USD'} options=${L.CURRENCIES} disabled=${!ed} onChange=${v => upd(f, 'currency', v)} /></td>
            <td class=${!(+f.amount) ? 'need' : ''}><${Num} value=${f.amount} disabled=${!ed} onCommit=${v => upd(f, 'amount', v)} /></td>
            <td class="r">${+f.amount ? fmt(L.usdOf(f.amount, f.currency, st)) : ''}${later ? html`<div><span class="pill" title=${'Due after ' + fmtDate(C.T.fixCut, true) + ' — beyond the next ' + C.T.fixDays + ' days, so not in the cash balance yet'}>not counted yet</span></div>` : ''}${inOpen ? html`<div><span class="pill" title=${'On or before the bank balance date (' + fmtDate(L.addDays(C.T.start, -1), true) + ') — taken as already paid, so not counted. Give it a later date if it is still to be paid.'}>in opening balance</span></div>` : ''}</td>
            <td><${Txt} value=${f.note} disabled=${!ed} onCommit=${v => upd(f, 'note', v)} /></td>
            <td class="muted small">${f.updated_at ? whoName(f.updated_by) + ' · ' + ago(f.updated_at) : ''}</td>
            <td>${ed ? html`<button class="icon" title="Delete" aria-label="Delete" onClick=${() => confirmBox('Delete "' + (f.description || 'this line') + '"?', () => del('fixed', f.id, 'fixed: ' + f.description))}>🗑</button>` : ''}</td></tr>`; })}
          ${hidden.length ? html`<tr><td colspan="9" class="small muted">${allDates ? 'Showing every date. ' : hidden.length + ' line' + (hidden.length > 1 ? 's' : '') + ' dated outside the period (USD ' + fmt(hidden.reduce((x, f) => x + L.usdOf(f.amount, f.currency, st), 0)) + ', e.g. later loan instalments) — not counted; they come in when the period moves. '}<button class="lnk" onClick=${() => setAllDates(!allDates)}>${allDates ? 'Show the period only' : 'Show them'}</button></td></tr>` : ''}
          ${rows.length && !shown.length ? html`<tr><td colspan="9" class="empty">No lines match the filters. <button class="lnk" onClick=${() => setFv({ sort: null, f: {} })}>Clear all</button></td></tr>` : ''}
          ${!rows.length ? html`<tr><td colspan="9" class="empty">No fixed payments yet.${ed ? ' Add a line or use the recurring list.' : ''}</td></tr>` : ''}
        </tbody><tfoot>${shown.length !== rows.length ? html`<tr><td colspan="5">Shown — ${shown.length} line${shown.length === 1 ? '' : 's'}</td><td class="r b">${fmt(shown.reduce((x, f) => x + L.usdOf(f.amount, f.currency, st), 0))}</td><td colspan="3"></td></tr>` : ''}${C.T.fixCut ? html`<tr><td colspan="5">Counted (due by ${fmtDate(C.T.fixCut)})</td><td class="r b">${fmt(C.T.fix)}</td><td colspan="3"></td></tr>` : ''}<tr><td colspan="5">${C.T.fixCut ? 'All lines in the period' : 'Total in the period'}</td><td class="r b">${fmt(allRows.filter(f => !outside(f)).reduce((a, f) => a + L.usdOf(f.amount, f.currency, st), 0))}</td><td colspan="3"></td></tr></tfoot></table></div>
        <div class="cats">${Object.keys(byCat).map(k => html`<span class="cat">${k} <b>${fmt(byCat[k])}</b></span>`)}</div>
      <//>
      ${showMaster ? html`<${FixedMaster} ed=${ed} />` : ''}
      ${imp ? html`<${FixedImport} imp=${imp} onClose=${() => setImp(null)} />` : ''}
      ${loan ? html`<${LoanImport} imp=${loan} onClose=${() => setLoan(null)} />` : ''}
      ${dlOpen ? html`<${FixedDownload} cols=${FCOLS} v=${fv} onClose=${() => setDlOpen(false)} />` : ''}
    </div>`;
  }
  function FixedImport({ imp, onClose }) {
    const s = S(); const st = s.settings; const [cur, setCur] = useState(imp.P.currency || 'LKR'); const [o, setO] = useState({ replace: true, months: true, clean: true }); const [busy, setBusy] = useState('');
    const plan = L.planFixedImport(s, imp.P, { currency: cur, replace: o.replace, months: o.months, clean: o.clean });
    const sups = G.data.suppliers.filter(x => +x.total_usd > 0.5); const due = m => m.frequency === 'quarterly' ? 'quarterly (Jan, Apr, Jul, Oct), day ' + m.due_day : m.due_day === 'last' ? (/set the day/.test(m.note) ? 'month end — set the day' : 'month end') : 'day ' + m.due_day;
    const apply = async () => {
      try {
        setBusy('Recurring list…'); await G.store.upsertMany('fixed_master', plan.masters); if (plan.removeMasters.length) await G.store.removeMany('fixed_master', plan.removeMasters);
        if (plan.removeEntries.length) { setBusy('Removing placeholders…'); await G.store.removeMany('fixed', plan.removeEntries); }
        if (plan.entries.length) { await G.store.upsertMany('fixed', plan.entries, (i, n) => setBusy('Fixed payment lines ' + i + '/' + n)); }
        if (G.mode === 'artifact') G.store.log({ tbl: 'fixed', op: 'import', row_id: null, detail: imp.file + ': ' + plan.masters.length + ' recurring items, ' + plan.entries.length + ' lines', user_name: whoName(actorId()) });
        toast(plan.masters.length + ' recurring fixed payments and ' + plan.entries.length + ' lines added'); onClose();
      } catch (e) { toast('Stopped: ' + errMsg(e), 'err'); setBusy(''); }
    };
    return html`<${Dialog} title=${'Fixed payment list — ' + imp.file} onClose=${onClose} wide=${true}>
      <p>${imp.P.items.length} items · ${cur} ${fmt(imp.P.total)} a month (USD ${fmt(plan.usdMonth)} at ${fmt(st.fx_lkr, 2)})${plan.needsDate ? ' · ' + plan.needsDate + ' say "within the month" — put on the month end until you set the day' : ''}.</p>
      <div class="inrow"><span>Amounts are in</span><${Sel} value=${cur} options=${L.CURRENCIES} onChange=${setCur} /></div>
      <div class="scroll mt" style="max-height:44vh"><table class="tbl compact"><thead><tr><th>Category</th><th>Item</th><th>When</th><th>Basis</th><th class="r">Amount</th><th class="r">USD</th><th>In payables</th></tr></thead><tbody>
        ${plan.masters.map(m => { const sp = m.supplier_id ? s.supMap[m.supplier_id] : null; return html`<tr><td class="small">${m.category}</td><td>${m.description}</td><td class="small">${due(m)}</td><td class="small muted">${(m.note || '').split(' · ').slice(1).join(' · ').replace(' — set the day', '')}</td><td class="r">${fmt(m.amount)}</td><td class="r">${fmt(L.usdOf(m.amount, m.currency, st))}</td><td class="small">${sp ? html`<span class="pill warn">${sp.name}</span>` : ''}</td></tr>`; })}
      </tbody></table></div>
      <div class="form-checks mt">
        <label class="chk"><input type="checkbox" checked=${o.replace} onChange=${e => setO({ ...o, replace: e.target.checked })} /> Replace the recurring list${(s.fixed_master || []).length ? ' (' + (s.fixed_master || []).length + ' current item' + ((s.fixed_master || []).length === 1 ? '' : 's') + ')' : ''}</label>
        <label class="chk"><input type="checkbox" checked=${o.months} onChange=${e => setO({ ...o, months: e.target.checked })} /> Add the lines for ${plan.months.map(m => m.label).join(', ') || 'the period'} (${plan.entries.length} lines; months already added are skipped)</label>
        ${plan.placeholders ? html`<label class="chk"><input type="checkbox" checked=${o.clean} onChange=${e => setO({ ...o, clean: e.target.checked })} /> Remove ${plan.placeholders} empty placeholder line(s) this list covers</label>` : ''}
      </div>
      ${plan.linked ? html`<p class="small warnc">Items marked "in payables" pay ${plan.linked} supplier${plan.linked > 1 ? 's' : ''} in the payables list. They are linked to those suppliers, which move off Supplier payments to the "Suppliers paid as fixed" tab so nobody allocates them twice. Change a link in the Recurring list.</p>` : ''}
      <div class="row-end"><button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${!!busy} onClick=${apply}>${busy || 'Add ' + plan.masters.length + ' fixed payments'}</button></div><//>`;
  }
  // Download the fixed payments of a chosen date range as an Excel file
  function FixedDownload({ cols, v, onClose }) {
    const s = S(); const st = s.settings; const all = G.data.fixed; const today = L.localToday(); const cut = L.fixedCutoff(st); const links = fixedLinks();
    const dates = all.map(f => f.fdate).filter(L.isISO).sort(); const mo = (d, n) => { const y = +d.slice(0, 4), m = +d.slice(5, 7) + n; const yy = y + Math.floor((m - 1) / 12), mm = ((m - 1) % 12 + 12) % 12 + 1; return { a: L.dayInMonth(yy, mm, 1), b: L.dayInMonth(yy, mm, 'last') }; };
    const presets = [['period', 'This period', st.period_start, st.period_end], cut ? ['next', 'Next ' + cut.days + ' days', cut.from, cut.cut] : null, ['this', 'This month', mo(today, 0).a, mo(today, 0).b], ['nextm', 'Next month', mo(today, 1).a, mo(today, 1).b], ['all', 'All dates', dates[0] || st.period_start, dates[dates.length - 1] || st.period_end]].filter(Boolean);
    const filtersOn = cols.some(c => !c.none && isOn(c, v.f[c.k]));
    const [f, setF] = useState({ from: st.period_start, to: st.period_end, undated: true, useFilters: false }); const [busy, setBusy] = useState(false);
    const ok = L.isISO(f.from) && L.isISO(f.to) && f.from <= f.to;
    const base = f.useFilters ? viewRows(all, cols, v) : all;
    const pick = ok ? base.filter(x => L.isISO(x.fdate) ? x.fdate >= f.from && x.fdate <= f.to : f.undated) : [];
    const usd = pick.reduce((a, x) => a + L.usdOf(x.amount, x.currency, st), 0); const undatedN = base.filter(x => !L.isISO(x.fdate)).length;
    const status = x => !L.isISO(x.fdate) ? 'No date' : !(+x.amount) ? 'No amount' : x.fdate < st.period_start || x.fdate > st.period_end ? 'Outside the period' : cut && x.fdate > cut.cut ? 'Due later — not counted yet' : 'Counted';
    const label = (presets.find(p => p[2] === f.from && p[3] === f.to) || [])[1];
    const go = async () => {
      setBusy(true);
      try {
        if (!window.ExcelJS) await window.CAStore.loadScript('vendor/exceljs-4.4.0.min.js');
        const wb = window.CAExcel.buildFixed(window.ExcelJS, s, pick, { from: f.from, to: f.to, label: (label ? label + ': ' : '') + L.fmtDate(f.from, true) + ' to ' + L.fmtDate(f.to, true), note: (cut ? 'counted up to ' + L.fmtDate(cut.cut, true) + ' (next ' + cut.days + ' days)' : 'whole period counted') + (f.useFilters ? ' · table filters applied' : '') + (f.undated && undatedN ? ' · includes lines without a date' : ''), status, apName: x => (links.byFixed[x.id] || {}).name, who: x => x.updated_at ? whoName(x.updated_by) : '' });
        await saveXlsx(wb, 'Fixed_payments_' + f.from + '_to_' + f.to + '.xlsx'); toast('Fixed payments downloaded — ' + pick.length + ' lines'); onClose();
      } catch (e) { if (!(e && e.code === 'declined')) toast('Not saved: ' + errMsg(e), 'err'); }
      setBusy(false);
    };
    return html`<${Dialog} title="Download fixed payments" onClose=${onClose}>
      <div class="presets">${presets.map(p => html`<button class=${'btn sm' + (f.from === p[2] && f.to === p[3] ? ' on' : '')} aria-pressed=${f.from === p[2] && f.to === p[3] ? 'true' : 'false'} onClick=${() => setF({ ...f, from: p[2], to: p[3] })}>${p[1]}</button>`)}</div>
      <div class="form2 mt">
        <label>From<input type="date" name="dl_from" value=${f.from || ''} onChange=${e => setF({ ...f, from: e.target.value })} /></label>
        <label>To<input type="date" name="dl_to" value=${f.to || ''} onChange=${e => setF({ ...f, to: e.target.value })} /></label>
      </div>
      <div class="form-checks mt">
        ${undatedN ? html`<label class="chk"><input type="checkbox" checked=${f.undated} onChange=${e => setF({ ...f, undated: e.target.checked })} /> Include ${undatedN} line${undatedN > 1 ? 's' : ''} without a date</label>` : ''}
        ${filtersOn ? html`<label class="chk"><input type="checkbox" checked=${f.useFilters} onChange=${e => setF({ ...f, useFilters: e.target.checked })} /> Only lines that match the table's filters (${cols.filter(c => !c.none && isOn(c, v.f[c.k])).map(c => c.label).join(', ')})</label>` : ''}
      </div>
      ${!ok ? html`<p class="neg">Pick a From date on or before the To date.</p>` : html`<p class="mt"><b>${pick.length}</b> line${pick.length === 1 ? '' : 's'} · USD <b>${fmt(usd)}</b>${(() => { const n = new Set(pick.map(x => x.category || 'Other fixed')).size; return pick.length ? ' · ' + n + (n === 1 ? ' category' : ' categories') : ''; })()}. Excel file with every line (USD worked out from the LKR rate, so it recalculates) and a summary by category and by month.</p>`}
      <div class="row-end"><button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${!ok || !pick.length || busy} onClick=${go}>${busy ? 'Preparing…' : '⬇ Download Excel'}</button></div><//>`;
  }
  function LoanImport({ imp, onClose }) {
    const s = S(); const st = s.settings; const P = imp.P; const months = [...new Set(P.rows.map(r => r.month))];
    const def = st.period_start ? st.period_start.slice(0, 7) : L.localToday().slice(0, 7);
    const [f, setF] = useState({ lender: P.lender || '', currency: 'USD', day: 14, from: months.find(m => m >= def) || months[0] }); const [busy, setBusy] = useState('');
    const plan = L.planLoanImport(s, P, { lender: f.lender || 'Loan', currency: f.currency, day: Math.min(31, Math.max(1, Math.round(+f.day || 14))), from: f.from });
    const show = P.rows.filter(r => r.month >= f.from).slice(0, 8); const gl = { term: 'Term loan', import: 'Import loans', loan: 'Loan' };
    const apply = async () => {
      try {
        if (plan.remove.length) { setBusy('Removing months no longer in the schedule…'); await G.store.removeMany('fixed', plan.remove); }
        await G.store.upsertMany('fixed', plan.entries, (i, n) => setBusy('Loan lines ' + i + '/' + n));
        if (G.mode === 'artifact') G.store.log({ tbl: 'fixed', op: 'import', row_id: null, detail: imp.file + ': ' + plan.lender + ' schedule, ' + plan.entries.length + ' lines from ' + plan.from, user_name: whoName(actorId()) });
        toast(plan.entries.length + ' ' + plan.lender + ' repayment lines added — USD ' + fmt(plan.usdPeriod) + ' in the period'); onClose();
      } catch (e) { toast('Stopped: ' + errMsg(e), 'err'); setBusy(''); }
    };
    return html`<${Dialog} title=${'Loan schedule — ' + imp.file} onClose=${onClose} wide=${true}>
      <p>${P.title || 'Loan repayment schedule'} · ${P.rows.length} months, ${L.fmtDate(P.rows[0].date, true).replace(/^1 /, '')} to ${L.fmtDate(P.rows[P.rows.length - 1].date, true).replace(/^1 /, '')} · ${P.groups.map(g => gl[g]).join(' + ')}.</p>
      <div class=${'chk-box ' + (P.check.ok && !P.check.rowMismatch ? 'ok' : 'bad')}>${P.check.ok && !P.check.rowMismatch ? '✓ The months add up to the sheet\'s TOTAL (' + fmt(P.check.sum, 2) + ').' : 'Check the file: the months add up to ' + fmt(P.check.sum, 2) + ' but the TOTAL row says ' + fmt(P.check.sheetTotal, 2) + (P.check.rowMismatch ? '; ' + P.check.rowMismatch + ' month(s) differ from their total column' : '') + '.'}</div>
      <div class="form2 mt">
        <label>Lender<input value=${f.lender} onInput=${e => setF({ ...f, lender: e.target.value })} placeholder="e.g. DFCC" /></label>
        <label>Amounts are in<${Sel} value=${f.currency} options=${L.CURRENCIES} onChange=${v => setF({ ...f, currency: v })} /></label>
        <label>Paid on day of the month<input inputmode="numeric" value=${f.day} onInput=${e => setF({ ...f, day: e.target.value })} /></label>
        <label>Add from<${Sel} value=${f.from} options=${months.map(m => [m, L.fmtDate(m + '-01', true).replace(/^1 /, '')])} onChange=${v => setF({ ...f, from: v })} /></label>
      </div>
      <div class="scroll mt"><table class="tbl compact"><thead><tr><th>Month</th>${P.groups.map(g => html`<th class="r">${gl[g]}</th>`)}<th class="r">Total</th><th>Counted</th></tr></thead><tbody>
        ${show.map(r => { const d = L.dayInMonth(+r.month.slice(0, 4), +r.month.slice(5, 7), plan.day); const inP = d >= st.period_start && d <= st.period_end; const cut = L.fixedCutoff(st); return html`<tr><td>${L.fmtDate(d, true)}</td>${P.groups.map(g => html`<td class="r">${r.by[g] ? fmt(r.by[g], 2) : ''}</td>`)}<td class="r b">${fmt(r.total, 2)}</td><td class="small">${!inP ? 'after the period' : cut && d > cut.cut ? 'from ' + L.fmtDate(L.addDays(d, -cut.days)) : 'yes'}</td></tr>`; })}
        ${P.rows.filter(r => r.month >= f.from).length > show.length ? html`<tr><td colspan=${P.groups.length + 3} class="muted small">… and ${P.rows.filter(r => r.month >= f.from).length - show.length} more months to ${L.fmtDate(plan.last, true)}</td></tr>` : ''}
      </tbody></table></div>
      <p class="small">${plan.entries.length} lines (${plan.isNew} new${plan.entries.length - plan.isNew ? ', ' + (plan.entries.length - plan.isNew) + ' updated' : ''}${plan.remove.length ? ', ' + plan.remove.length + ' removed' : ''}) under Loan repayments. In the current period: ${plan.inPeriod.length} lines, ${f.currency} ${fmt(plan.inPeriod.reduce((x, e) => x + e.amount, 0), 2)}. Lines after the period are kept and count once the period reaches them. ${P.groups.includes('import') ? 'The schedule gives only the month for import loans, so they are put on the same day — change a line\'s date on Fixed payments if a loan matures on another day.' : ''}</p>
      <div class="row-end"><button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${!!busy || !plan.entries.length} onClick=${apply}>${busy || 'Add ' + plan.entries.length + ' repayment lines'}</button></div><//>`;
  }
  // suppliers with an outstanding balance, for linking a recurring fixed payment to the payables list
  function apOptions(cur) { const s = S(); const list = G.data.suppliers.filter(x => +x.total_usd > 0.5 || x.id === cur).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    return [['', '— not in payables —'], ...list.map(x => [x.id, x.name + ' · ' + x.id])]; }
  function FixedMaster({ ed }) {
    useG(); const s = S(); const st = s.settings; const rows = [...G.data.fixed_master].sort((a, b) => (a.sort || 0) - (b.sort || 0));
    const upd = (m, k, v) => save('fixed_master', { ...m, [k]: v }, 'recurring: ' + m.description + ' ' + k);
    const FREQ = { monthly: 'Monthly', quarterly: 'Quarterly', once: 'One-off' };
    const MCOLS = [
      { k: 'category', label: 'Category', get: m => m.category },
      { k: 'description', label: 'Description', get: m => m.description },
      { k: 'currency', label: 'Cur.', get: m => m.currency || 'USD' },
      { k: 'amount', label: 'Amount', type: 'num', get: m => +m.amount ? +m.amount : null },
      { k: 'due', label: 'Due day', get: m => m.due_day == null ? null : String(m.due_day), sortBy: m => m.due_day === 'last' ? 99 : m.due_day == null ? null : +m.due_day },
      { k: 'freq', label: 'Frequency', get: m => FREQ[m.frequency || 'monthly'] || m.frequency },
      { k: 'ap', label: 'Pays AP supplier', get: m => m.supplier_id ? (s.supMap[m.supplier_id] || {}).name || m.supplier_id : null },
      { k: 'note', label: 'Note', get: m => m.note },
      { k: 'active', label: 'Active', get: m => m.active !== false ? 'Yes' : 'No' },
      { k: '_x', none: true }];
    const [mv, setMv] = useView('recurring'); const mshown = viewRows(rows, MCOLS, mv);
    const months = L.monthsInRange(st.period_start, st.period_end); const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const addToPeriod = async () => {
      let n = 0;
      for (const m of rows.filter(x => x.active !== false && x.frequency !== 'once')) for (const mo of months) {
        const exists = G.data.fixed.some(f => (f.master_id === m.id && f.fdate && f.fdate.slice(0, 7) === mo.key) || (f.category === m.category && ((f.fdate && f.fdate.slice(0, 7) === mo.key) || (!f.fdate && new RegExp('\\b' + MON[mo.m - 1] + '\\b', 'i').test(f.description || '')))));
        if (exists) continue; if (m.frequency === 'quarterly' && !L.QUARTER_MONTHS.includes(mo.m)) continue; n++;
        await save('fixed', { id: m.id + '-' + mo.key, fdate: m.due_day ? L.dayInMonth(mo.y, mo.m, m.due_day) : null, category: m.category, description: m.description + ' - ' + MON[mo.m - 1], currency: m.currency || 'USD', amount: m.amount || null, note: m.note || null, master_id: m.id }, 'fixed: from recurring list');
      }
      toast(n ? n + ' fixed payment' + (n > 1 ? 's' : '') + ' added for ' + months.map(m => m.label).join(', ') : 'Every recurring item is already in the period');
    };
    return html`<${Section} title="Recurring fixed payments" sub="The standing list. 'Add to the period' creates one line per month for each monthly item (quarterly items in Jan, Apr, Jul and Oct) that is not in the period yet. Due day: a number, or 'last'. Upload an updated fixed payment list on the page above to replace it."
      actions=${ed ? html`<button class="btn" onClick=${() => save('fixed_master', { id: L.uid('m'), category: 'Other fixed', description: 'New recurring payment', currency: 'USD', amount: null, due_day: null, frequency: 'monthly', active: true, sort: rows.length + 1 })}>+ Add item</button><button class="btn primary" onClick=${addToPeriod}>Add to the period</button>` : ''}>
      <${ViewBar} cols=${MCOLS} v=${mv} setV=${setMv} shown=${mshown.length} total=${rows.length} />
      <div class="scroll"><table class="tbl edit"><thead><${HeadRow} cols=${MCOLS} rows=${rows} v=${mv} setV=${setMv} /></thead><tbody>
        ${mshown.map(m => html`<tr key=${m.id}><td><${Sel} value=${m.category} options=${[...new Set([...L.FIXED_CATEGORIES, m.category])]} disabled=${!ed} onChange=${v => upd(m, 'category', v)} /></td>
          <td><${Txt} value=${m.description} disabled=${!ed} onCommit=${v => upd(m, 'description', v)} cls="wide" /></td>
          <td><${Sel} value=${m.currency || 'USD'} options=${L.CURRENCIES} disabled=${!ed} onChange=${v => upd(m, 'currency', v)} /></td>
          <td><${Num} value=${m.amount} disabled=${!ed} onCommit=${v => upd(m, 'amount', v)} /></td>
          <td><${Txt} value=${m.due_day == null ? '' : String(m.due_day)} disabled=${!ed} onCommit=${v => upd(m, 'due_day', v === 'last' ? 'last' : (L.parseNum(v) ? String(Math.round(L.parseNum(v))) : null))} cls="short" placeholder="e.g. 25" /></td>
          <td><${Sel} value=${m.frequency || 'monthly'} options=${[['monthly', 'Monthly'], ['quarterly', 'Quarterly (Jan, Apr, Jul, Oct)'], ['once', 'One-off']]} disabled=${!ed} onChange=${v => upd(m, 'frequency', v)} /></td>
          <td><${Sel} cls="apsup" value=${m.supplier_id || ''} options=${apOptions(m.supplier_id)} disabled=${!ed} onChange=${v => upd(m, 'supplier_id', v || null)} /></td>
          <td><${Txt} value=${m.note} disabled=${!ed} onCommit=${v => upd(m, 'note', v)} /></td>
          <td><input type="checkbox" checked=${m.active !== false} disabled=${!ed} onChange=${e => upd(m, 'active', e.target.checked)} /></td>
          <td>${ed ? html`<button class="icon" aria-label="Delete" onClick=${() => confirmBox('Delete the recurring item "' + m.description + '"?', () => del('fixed_master', m.id))}>🗑</button>` : ''}</td></tr>`)}
        ${!rows.length ? html`<tr><td colspan="10" class="empty">No recurring items.</td></tr>` : ''}</tbody></table></div><//>`;
  }

  // ------------------------------------------------------------------ pages: Expected receipts
  function PageReceipts() {
    useG(); const s = S(); const c = ctx(); const st = s.settings; const ed = L.canEdit(c, 'receipts');
    const rows = [...G.data.receipts].sort((a, b) => (a.rdate || '9999') < (b.rdate || '9999') ? -1 : 1); const psR = L.projStart(st);
    const upd = (r, k, v) => save('receipts', { ...r, [k]: v }, 'receipt ' + (r.rdate || '') + ' ' + k);
    const inc = rows.filter(r => r.included !== false); const totU = inc.reduce((a, r) => a + L.usdOf(r.amount, r.currency, st), 0);
    const byConf = {}; inc.forEach(r => { byConf[r.confidence || 'Likely'] = (byConf[r.confidence || 'Likely'] || 0) + L.usdOf(r.amount, r.currency, st); });
    const lag = +st.pay_lag_days || 0;
    const RCOLS = [
      { k: 'rdate', label: 'Date', type: 'date', get: r => r.rdate },
      { k: 'pay', label: 'Pay suppliers', type: 'date', get: r => L.isISO(r.rdate) ? L.addDays(r.rdate, lag) : null },
      { k: 'source', label: 'Customer / source', get: r => r.source },
      { k: 'description', label: 'What for', get: r => r.description },
      { k: 'confidence', label: 'Confidence', get: r => r.confidence || 'Likely' },
      { k: 'currency', label: 'Cur.', get: r => r.currency || 'USD' },
      { k: 'amount', label: 'Amount', type: 'num', cls: 'r', get: r => +r.amount ? +r.amount : null },
      { k: 'usd', label: 'USD', type: 'num', cls: 'r', get: r => +r.amount ? L.usdOf(r.amount, r.currency, st) : null },
      { k: 'count', label: 'Count', get: r => r.included !== false ? 'Yes' : 'No' },
      { k: 'changed', label: 'Last change', get: r => r.updated_at ? whoName(r.updated_by) : null, sortBy: r => r.updated_at || null },
      { k: '_x', none: true }];
    const [rv, setRv] = useView('receipts'); const rshown = viewRows(rows, RCOLS, rv);
    return html`<div class="page">
      <header class="pg-head"><div><p class="eyebrow">Step 2 · Commercial</p><h1>Expected receipts</h1><p class="lede">Commercial keeps the receipts they expect up to date. Each receipt opens a payment round ${lag} day${lag === 1 ? '' : 's'} later on the supplier payments page.</p></div></header>
      <div class="tiles four">
        <${Tile} label="Expected (counted)" value=${fmt(totU)} sub=${inc.length + ' receipts'} tone="in" />
        ${L.CONFIDENCE.map(k => html`<${Tile} label=${k} value=${fmt(byConf[k] || 0)} />`)}
      </div>
      <${Section} title="Receipts" sub=${ed ? 'Untick "Count" to keep a receipt on the list without counting it in the balance.' : 'You can view this list.'}
        actions=${ed ? html`<button class="btn primary" onClick=${() => save('receipts', { id: L.uid('r'), rdate: st.period_start, source: null, description: null, currency: 'USD', amount: null, confidence: 'Likely', included: true }, 'receipt added')}>+ Add a receipt</button>` : ''}>
        <${ViewBar} cols=${RCOLS} v=${rv} setV=${setRv} shown=${rshown.length} total=${rows.length} />
        <div class="scroll"><table class="tbl edit"><thead><${HeadRow} cols=${RCOLS} rows=${rows} v=${rv} setV=${setRv} /></thead><tbody>
          ${rshown.map(r => { const inOpen = L.isISO(r.rdate) && r.rdate >= st.period_start && r.rdate < psR; return html`<tr key=${r.id} data-id=${r.id} class=${r.included === false || inOpen ? 'off' : ''}>
            <td class=${!L.isISO(r.rdate) ? 'need' : ''}><${DateIn} value=${r.rdate} disabled=${!ed} onCommit=${v => upd(r, 'rdate', v)} />${inOpen ? html`<div><span class="pill" title=${'On or before the bank balance date (' + fmtDate(L.addDays(psR, -1), true) + ') — taken as already received, so not counted. Give it a later date if it has not come in yet.'}>in opening balance</span></div>` : ''}</td>
            <td class="muted">${L.isISO(r.rdate) ? fmtDate(L.addDays(r.rdate, lag)) : ''}</td>
            <td><${Txt} value=${r.source} disabled=${!ed} onCommit=${v => upd(r, 'source', v)} placeholder="Customer" /></td>
            <td><${Txt} value=${r.description} disabled=${!ed} onCommit=${v => upd(r, 'description', v)} cls="wide" placeholder="Invoice / shipment" /></td>
            <td><${Sel} value=${r.confidence || 'Likely'} options=${L.CONFIDENCE} disabled=${!ed} onChange=${v => upd(r, 'confidence', v)} /></td>
            <td><${Sel} value=${r.currency || 'USD'} options=${L.CURRENCIES} disabled=${!ed} onChange=${v => upd(r, 'currency', v)} /></td>
            <td class=${!(+r.amount) ? 'need' : ''}><${Num} value=${r.amount} disabled=${!ed} onCommit=${v => upd(r, 'amount', v)} /></td>
            <td class="r">${fmt(L.usdOf(r.amount, r.currency, st))}</td>
            <td><input type="checkbox" checked=${r.included !== false} disabled=${!ed} onChange=${e => upd(r, 'included', e.target.checked)} aria-label="Count in the balance" /></td>
            <td class="muted small">${r.updated_at ? whoName(r.updated_by) + ' · ' + ago(r.updated_at) : ''}</td>
            <td>${ed ? html`<button class="icon" aria-label="Delete" onClick=${() => confirmBox('Delete the receipt of ' + fmtDate(r.rdate, true) + '?', () => del('receipts', r.id, 'receipt ' + r.rdate))}>🗑</button>` : ''}</td></tr>`; })}
          ${!rows.length ? html`<tr><td colspan="11" class="empty">No expected receipts yet.</td></tr>` : ''}
        </tbody><tfoot><tr><td colspan="7">Total counted</td><td class="r b">${fmt(totU)}</td><td colspan="3"></td></tr></tfoot></table></div>
      <//>
    </div>`;
  }

  // ------------------------------------------------------------------ pages: Supplier payments
  function PageSuppliers() {
    useG(); const s = S(); const c = ctx(); const st = s.settings; const C = L.compute(s); const ss = L.supplierSummary(s);
    const myDept = L.deptOf(c); const allLines = L.can(c, 'all_lines') || L.isAdmin(c);
    const [q, setQ] = useState(''); const [dept, setDept] = useState(() => (allLines || myDept === L.GUEST ? 'all' : myDept)); const [onlyBal, setOnlyBal] = useState(true); const [crit, setCrit] = useState(false);
    const [closed, setClosed] = useState({}); const [addDlg, setAddDlg] = useState(false); const [fxb, setFxb] = useState(null); const [groupBy, setGroupBy] = useState('line');
    const admin = L.isAdmin(c); const depts = [...G.data.departments].sort((a, b) => (a.sort || 0) - (b.sort || 0));
    const setResp = (x, v) => save('suppliers', { ...x, department_id: v || null }, 'responsible division: ' + x.name + ' → ' + (v ? deptName(v) : 'line default'));
    const rounds = L.payRounds(s); const payMap = {}; G.data.payments.forEach(p => { payMap[p.supplier_id + '|' + p.pay_date] = p; }); const paid = L.fixedPaid(s); const nPaid = Object.keys(paid).length;
    const lines = [...G.data.lines].sort((a, b) => (a.sort || 0) - (b.sort || 0));
    const ql = q.trim().toLowerCase();
    const sups = G.data.suppliers.filter(x => {
      if (paid[x.id]) return false;
      const d = L.supplierDept(x, s.lineMap); if (dept !== 'all' && d !== dept) return false;
      if (ql && !(x.name || '').toLowerCase().includes(ql) && !(x.id || '').toLowerCase().includes(ql)) return false;
      if (crit && !x.critical_rank) return false;
      if (onlyBal && !(+x.total_usd > 0.5) && !ss.planned[x.id] && !x.manual) return false; return true;
    }).sort((a, b) => (a.sort || 9999) - (b.sort || 9999));
    let groups;
    if (groupBy === 'dept') {
      groups = depts.map(d => ({ l: { id: 'd:' + d.id, name: d.name, dept: d.id }, rows: sups.filter(x => L.supplierDept(x, s.lineMap) === d.id) })).filter(g => g.rows.length);
      const none = sups.filter(x => !s.deptMap[L.supplierDept(x, s.lineMap)]); if (none.length) groups.push({ l: { id: 'd:_none', name: 'No responsible division' }, rows: none });
    } else {
      groups = lines.map(l => ({ l, rows: sups.filter(x => x.line_id === l.id) })).filter(g => g.rows.length);
      const orphan = sups.filter(x => !s.lineMap[x.line_id]); if (orphan.length) groups.push({ l: { id: '_none', name: 'No 13-week line', department_id: null }, rows: orphan });
    }
    const divCounts = rows => { const m = {}; rows.forEach(x => { const d = L.supplierDept(x, s.lineMap) || '_none'; m[d] = (m[d] || 0) + 1; }); return Object.entries(m).sort((p, q) => q[1] - p[1]); };
    const tot = { out: sum(sups, 'total_usd'), pl: sups.reduce((a, x) => a + (ss.planned[x.id] || 0), 0) };
    const dsum = (() => {
      const by = {}; G.data.suppliers.forEach(x => { if (paid[x.id]) return; const d0 = L.supplierDept(x, s.lineMap); const d = s.deptMap[d0] ? d0 : '_none'; (by[d] = by[d] || []).push(x); });
      const list = depts.filter(d => by[d.id]).map(d => ({ id: d.id, name: d.name, rows: by[d.id] })); if (by._none) list.push({ id: '_none', name: 'No responsible division', rows: by._none });
      return list.map(g0 => {
        const g = { ...g0, rows: g0.rows.filter(x => +x.total_usd > 0.5 || ss.planned[x.id] || x.manual) };
        let a92 = 0, at = 0; g.rows.forEach(x => { const ag = [x.age1, x.age2, x.age3, x.age4, x.age5].map(v => +v || 0); at += ag.reduce((p, q) => p + q, 0); a92 += ag[3] + ag[4]; });
        const out = sum(g.rows, 'total_usd'), avg = sum(g.rows, 'avg_monthly_usd'), pl = g.rows.reduce((p, x) => p + (ss.planned[x.id] || 0), 0);
        const n = g.rows.length;
        const byDate = rounds.map(r => g.rows.reduce((p, x) => p + (+((payMap[x.id + '|' + r.date] || {}).amount_usd) || 0), 0));
        return { ...g, out, avg, pl, n, byDate, o92: at ? a92 / at : 0, hasAge: at > 0 };
      }).filter(g => g.n || g.pl);
    })();
    const fixSum = (() => {
      if (!rounds.length) return null; const byDate = rounds.map(() => 0); let tot = 0;
      C.rows.forEach(r => { if (!r.fix) return; tot += r.fix; let i = 0; rounds.forEach((rd, k) => { if (rd.date <= r.d) i = k; }); byDate[i] += r.fix; });
      return tot ? { byDate, tot } : null;
    })();
    const canFixed = L.canView(c, 'fixed');
    const paidNote = nPaid ? html`<p class="small muted">${nPaid} supplier${nPaid > 1 ? 's are' : ' is'} paid through Fixed payments and not shown here (USD ${fmt(Object.keys(paid).reduce((a, id) => a + (+(s.supMap[id] || {}).total_usd || 0), 0))} outstanding) — see <a href="#paid-as-fixed">Suppliers paid as fixed</a>.</p>` : '';
    const lock = L.fixedLock(st) && !L.isAdmin(c);
    const setPay = async (sup, date, v) => {
      const id = sup.id + '|' + date; const why = 'payment ' + sup.name + ' ' + date;
      if (!v) { if (payMap[id]) await del('payments', id, why); return; }
      await save('payments', { id, supplier_id: sup.id, pay_date: date, amount_usd: L.r2(v), note: (payMap[id] || {}).note || null }, why + ' = ' + v);
    };
    const canAdd = (L.can(c, 'add_payee') && L.canEdit(c, 'suppliers') && !lock) || L.isAdmin(c);
    const deptOpts = [['all', 'All departments'], ...G.data.departments.slice().sort((a, b) => (a.sort || 0) - (b.sort || 0)).map(d => [d.id, d.name])];
    return html`<div class="page">
      <header class="pg-head"><div><p class="eyebrow">Step 3 · Departments</p><h1>Supplier payments</h1><p class="lede">Each division plans payments for the suppliers it is responsible for (the Division column of the payables workbook; admins can change it). Type an amount in USD under a payment date; everyone sees the cash available update at once.</p>${paidNote}</div>
        <div class="head-act">${canAdd ? html`<button class="btn" onClick=${() => setAddDlg(true)}>+ Add a payee</button>` : ''}</div></header>
      ${lock ? html`<div class="banner warn"><div><b>Waiting for Finance.</b> Supplier payments open once Finance confirms the fixed payments (step 1). You can look through the list meanwhile.</div><a class="btn" href="#fixed">Fixed payments</a></div>` : ''}
      <div class="roundstrip" aria-label="Cash available on each payment date">${rounds.map(r => { const a = C.availOn(r.date); return html`<div class=${'rchip' + (a != null && a < 0 ? ' bad' : '')}><span>${L.dow(r.date)} ${fmtDate(r.date)}</span><b>${a == null ? (r.past ? 'in opening balance' : 'outside period') : fmt(a)}</b><small>${r.past ? 'on or before the balance date' : r.kind === 'receipt' ? 'after receipt ' + fmtDate(r.receipts[0].rdate) : r.kind === 'extra' ? 'extra date' : 'planned date'}</small></div>`; })}
        ${!rounds.length ? html`<div class="muted">No payment dates yet — add expected receipts first.</div>` : ''}</div>
      <div class="toolbar">
        <input class="search" type="search" placeholder="Search supplier or vendor no." value=${q} onInput=${e => setQ(e.target.value)} />
        <${Sel} value=${dept} options=${deptOpts} onChange=${setDept} />
        <${Sel} value=${groupBy} options=${[['line', 'Group by 13-week line'], ['dept', 'Group by responsible division']]} onChange=${setGroupBy} />
        <label class="chk"><input type="checkbox" checked=${onlyBal} onChange=${e => setOnlyBal(e.target.checked)} /> With a balance or plan</label>
        <label class="chk"><input type="checkbox" checked=${crit} onChange=${e => setCrit(e.target.checked)} /> Critical only</label>
        <span class="muted small">${sups.length} suppliers · outstanding USD ${fmt(tot.out)} · planned USD ${fmt(tot.pl)} · left USD ${fmt(tot.out - tot.pl)}</span>
      </div>
      <div class="grid-wrap"><table class="tbl grid"><thead>
        ${fixSum ? html`<tr key="ds-fixed" class=${'dsum fx' + (dsum.length ? '' : ' last')} title=${'Fixed payments counted in the balance (' + (C.T.fixCut ? 'due by ' + fmtDate(C.T.fixCut, true) : 'whole period') + '), shown under the payment date they fall after — from that date until the next one; any before the first date are in the first column. Click a figure for the breakdown by category.'}
          onClick=${() => setFxb({})}>
          <td class="stick"><b>Fixed payments</b> <span class="muted small">${C.T.fixCut ? 'next ' + C.T.fixDays + ' days' : 'whole period'}${st.fixed_confirmed ? '' : ' · not confirmed'}</span></td>
          <td><span class="muted small">Finance</span></td><td></td><td></td><td></td><td></td>
          ${fixSum.byDate.map((v, i) => html`<td class=${'r' + (v ? ' fxv' : '')} onClick=${v ? e => { e.stopPropagation(); setFxb({ from: i ? rounds[i].date : null, to: i < rounds.length - 1 ? L.addDays(rounds[i + 1].date, -1) : null, label: 'Fixed payments under ' + L.dow(rounds[i].date) + ' ' + fmtDate(rounds[i].date) }); } : null}>${v ? fmt(v) : ''}</td>`)}
          <td class="r fxv">${fmt(fixSum.tot)}</td><td></td></tr>` : ''}
        ${dsum.map((g, i) => html`<tr key=${'ds-' + g.id} class=${'dsum' + (g.id === myDept ? ' mine' : '') + (dept === g.id ? ' on' : '') + (i === dsum.length - 1 ? ' last' : '')} title=${g.id === '_none' ? '' : dept === g.id ? 'Click to show all departments' : 'Click to show only ' + g.name}
          onClick=${() => { if (g.id !== '_none') setDept(dept === g.id ? 'all' : g.id); }}>
          <td class="stick"><b>${g.name}</b> <span class="muted small">${g.n} supplier${g.n === 1 ? '' : 's'}</span></td>
          <td>${g.id === myDept ? html`<${Pill} k="mine">yours</${Pill}>` : ''}</td>
          <td class="r">${fmt(g.out)}</td><td class="r">${g.avg ? fmt(g.avg) : '—'}</td><td class=${'r' + (g.avg && g.out / g.avg > 6 ? ' warnc' : '')}>${g.avg ? (g.out / g.avg).toFixed(1) : '—'}</td>
          <td><small class=${g.o92 > 0.5 ? 'neg' : 'muted'}>${g.hasAge ? Math.round(g.o92 * 100) + '% > 92 d' : ''}</small></td>
          ${g.byDate.map(v => html`<td class="r">${v ? fmt(v) : ''}</td>`)}
          <td class="r">${fmt(g.pl)}</td><td class=${'r' + (g.out - g.pl < -0.5 ? ' neg' : '')}>${fmt(g.out - g.pl)}</td></tr>`)}
        <tr><th class="stick">Supplier</th><th title=${admin ? 'You can change it here (admin)' : 'Set by an admin'}>Responsible</th><th class="r">Outstanding</th><th class="r">Avg / month</th><th class="r">Months</th><th>Ageing</th>
        ${rounds.map(r => { const a = C.availOn(r.date); return html`<th class="r rnd"><div>${L.dow(r.date)} ${fmtDate(r.date)}</div><small class=${a != null && a < 0 ? 'neg' : ''}>${r.past ? 'before balance date' : 'avail ' + (a == null ? '—' : fmt(a))}</small></th>`; })}
        <th class="r">Planned</th><th class="r">Left</th></tr></thead>
        ${groups.map(({ l, rows }) => {
          const open = !closed[l.id]; const gp = rows.reduce((a, x) => a + (ss.planned[x.id] || 0), 0);
          return html`<tbody key=${l.id}><tr class="grp" onClick=${() => setClosed({ ...closed, [l.id]: open })}><td class="stick"><span class="caret">${open ? '▾' : '▸'}</span> <b>${l.name}</b> <span class="muted small">${rows.length}</span></td>
            <td class="small">${l.dept ? (l.dept === myDept ? html`<${Pill} k="mine">yours</${Pill}>` : '') : divCounts(rows).map(([d, n]) => html`<${Pill} k=${d === myDept ? 'mine' : ''}>${deptName(d)} ${n}</${Pill}> `)}</td>
            <td class="r b">${fmt(sum(rows, 'total_usd'))}</td><td class="r">${fmt(sum(rows, 'avg_monthly_usd'))}</td><td></td><td></td>
            ${rounds.map(r => { const v = rows.reduce((a, x) => a + (+((payMap[x.id + '|' + r.date] || {}).amount_usd) || 0), 0); return html`<td class="r">${v ? fmt(v) : ''}</td>`; })}
            <td class="r b">${fmt(gp)}</td><td class="r">${fmt(sum(rows, 'total_usd') - gp)}</td></tr>
            ${open ? rows.map(x => {
              const why = L.planBlock(c, x, s); const pl = ss.planned[x.id] || 0; const over = pl > (+x.total_usd || 0) + 0.5 && !x.manual; const months = +x.avg_monthly_usd ? (+x.total_usd / +x.avg_monthly_usd) : null;
              const ages = [x.age1, x.age2, x.age3, x.age4, x.age5].map(v => +v || 0); const at = ages.reduce((a, b) => a + b, 0); const o92 = at ? (ages[3] + ages[4]) / at : 0;
              return html`<tr key=${x.id} data-id=${x.id} class=${(over ? 'over ' : '') + (x.active === false ? 'off' : '')}>
                <td class="stick"><div class="sname">${x.critical_rank ? html`<span class="rank" title="Critical supplier rank">${x.critical_rank}</span>` : ''}${x.name}</div><div class="muted small">${x.id}${x.currencies ? ' · ' + x.currencies : ''}${x.manual ? ' · added payee' : ''}${groupBy === 'dept' ? ' · ' + ((s.lineMap[x.line_id] || {}).name || '') : ''}${x.active === false ? ' · not in the latest upload' : ''}</div></td>
                <td>${admin ? html`<${Sel} cls="resp" value=${x.department_id || ''} options=${[['', 'Line default (' + deptName((s.lineMap[x.line_id] || {}).department_id) + ')'], ...depts.map(d => [d.id, d.name])]} onChange=${v => setResp(x, v)} />` : html`<${Pill} k=${L.supplierDept(x, s.lineMap) === myDept ? 'mine' : ''}>${deptName(L.supplierDept(x, s.lineMap))}</${Pill}>`}</td>
                <td class="r b">${fmt(x.total_usd)}</td><td class="r">${+x.avg_monthly_usd ? fmt(x.avg_monthly_usd) : '—'}</td><td class=${'r' + (months > 6 ? ' warnc' : '')}>${months == null ? '—' : months.toFixed(1)}</td>
                <td><div class="agebar" title=${L.AGE_BANDS.map((b, i) => b + ': ' + fmt(ages[i])).join('\n') + '\nOver 92 d: ' + Math.round(o92 * 100) + '%'}>${ages.map((v, i) => html`<i class=${'a' + i} style=${'width:' + (at ? v / at * 100 : 0) + '%'}></i>`)}</div><small class=${o92 > 0.5 ? 'neg' : 'muted'}>${at ? Math.round(o92 * 100) + '% > 92 d' : ''}</small></td>
                ${rounds.map(r => { const p = payMap[x.id + '|' + r.date]; const w2 = why || (r.past ? 'on or before the bank balance date (' + fmtDate(C.T.asAt || L.addDays(C.T.start, -1), true) + '), so taken as already paid. Give it a later date if it is still to be paid' : ''); return html`<td class=${'r cell' + (r.past ? ' past' : '')}><${Num} value=${p && p.amount_usd} disabled=${!!w2} title=${w2 ? 'Read only — ' + w2 : 'USD on ' + fmtDate(r.date, true)} dp=${0} onCommit=${v => setPay(x, r.date, v)} /></td>`; })}
                <td class="r b">${pl ? fmt(pl) : ''}</td><td class=${'r' + (over ? ' neg' : '')}>${fmt((+x.total_usd || 0) - pl)}</td></tr>`;
            }) : ''}</tbody>`;
        })}
        ${!groups.length ? html`<tbody><tr><td colspan=${8 + rounds.length} class="empty">No suppliers match.</td></tr></tbody>` : ''}
      </table></div>
      ${fxb ? html`<${FixedBreakdown} ...${fxb} onClose=${() => setFxb(null)} />` : ''}${addDlg ? html`<${AddPayee} onClose=${() => setAddDlg(false)} />` : ''}
    </div>`;
  }
  function AddPayee({ onClose }) {
    const s = S(); const c = ctx(); const my = L.deptOf(c); const all = L.can(c, 'all_lines') || L.isAdmin(c);
    const lines = [...G.data.lines].sort((a, b) => (a.sort || 0) - (b.sort || 0)); const depts = [...G.data.departments].sort((a, b) => (a.sort || 0) - (b.sort || 0));
    const [f, setF] = useState({ name: '', line_id: (lines[0] || {}).id, amount: '', note: '', dept: my !== L.GUEST ? my : ((depts[0] || {}).id) });
    return html`<${Dialog} title="Add a payee not in the payables list" onClose=${onClose}>
      <p class="muted">For advances or payments with no record in the ageing. The payee appears on the line you pick; plan the payment under a date as usual.</p>
      <div class="form2"><label class="span2">Payee name<input value=${f.name} onInput=${e => setF({ ...f, name: e.target.value })} /></label>
        <label>13-week line<${Sel} value=${f.line_id} options=${lines.map(l => [l.id, l.name])} onChange=${v => setF({ ...f, line_id: v })} /></label>
        <label>Amount needed (USD, optional)<input inputmode="decimal" value=${f.amount} onInput=${e => setF({ ...f, amount: e.target.value })} /></label>
        <label class="span2">Responsible division${all ? html`<${Sel} value=${f.dept} options=${depts.map(d => [d.id, d.name])} onChange=${v => setF({ ...f, dept: v })} />` : html`<input value=${deptName(f.dept)} disabled />`}</label></div>
      <div class="row-end"><button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${!f.name.trim() || !f.line_id} onClick=${async () => {
        const a = L.parseNum(f.amount) || 0; const id = 'MAN-' + Date.now().toString(36).toUpperCase();
        const ok = await save('suppliers', { id, name: f.name.trim(), line_id: f.line_id, category: 'Added payee', department_id: f.dept || null, critical_rank: null, currencies: 'USD', usd_incl: a, usd_only: a, eur_usd: 0, gbp_usd: 0, lkr: 0, total_usd: a, avg_monthly_usd: 0, age1: a, age2: 0, age3: 0, age4: 0, age5: 0, sort: 100000 + G.data.suppliers.length, manual: true, active: true }, 'payee added: ' + f.name);
        if (ok) { toast('Payee added'); onClose(); }
      }}>Add payee</button></div><//>`;
  }

  // ------------------------------------------------------------------ pages: Payables data
  function PageApFixed() {
    useG(); const s = S(); const c = ctx(); const st = s.settings; const ed = L.level(c, 'apfixed') === 'edit' && !L.fixedBlock(c, s);
    const paid = L.fixedPaid(s); const C = L.compute(s); const cut = C.T.fixCut; const links = fixedLinks();
    const [add, setAdd] = useState({ m: '', sup: '' });
    const rows = Object.keys(paid).map(id => { const x = s.supMap[id]; const masters = paid[id];
      const lines = G.data.fixed.filter(f => links.byFixed[f.id] && links.byFixed[f.id].id === id && L.isISO(f.fdate) && f.fdate >= st.period_start && f.fdate <= st.period_end);
      const counted = lines.filter(f => !cut || f.fdate <= cut).reduce((a, f) => a + L.usdOf(f.amount, f.currency, st), 0);
      const next = lines.map(f => f.fdate).filter(d => d >= L.localToday()).sort()[0] || null;
      const planned = G.data.payments.filter(p => p.supplier_id === id); const pl = planned.reduce((a, p) => a + (+p.amount_usd || 0), 0);
      return { x, masters, counted, next, planned, pl, over92: (+x.age4 || 0) + (+x.age5 || 0) }; }).sort((a, b) => (+b.x.total_usd || 0) - (+a.x.total_usd || 0));
    const ACOLS = [
      { k: 'name', label: 'Supplier', get: r => r.x.name },
      { k: 'resp', label: 'Responsible', get: r => deptName(L.supplierDept(r.x, s.lineMap)) || null },
      { k: 'out', label: 'Outstanding (USD)', type: 'num', cls: 'r', get: r => +r.x.total_usd || 0 },
      { k: 'over', label: 'Over 92 d', type: 'num', cls: 'r', get: r => r.over92 || null },
      { k: 'items', label: 'Paid by fixed payment', get: r => r.masters.map(m => m.description).join(', ') },
      { k: 'counted', label: cut ? 'Fixed by ' + fmtDate(cut) : 'Fixed in period', type: 'num', cls: 'r', get: r => r.counted },
      { k: 'next', label: 'Next due', type: 'date', get: r => r.next },
      { k: 'pl', label: 'Planned on Supplier payments', type: 'num', cls: 'r', get: r => r.pl || null }];
    const [av, setAv] = useView('apfixed'); const ashown = viewRows(rows, ACOLS, av);
    const T = { out: rows.reduce((a, r) => a + (+r.x.total_usd || 0), 0), counted: rows.reduce((a, r) => a + r.counted, 0), pl: rows.reduce((a, r) => a + r.pl, 0) };
    const unlink = m => save('fixed_master', { ...m, supplier_id: null }, 'recurring: ' + m.description + ' no longer pays an AP supplier');
    const removePlanned = r => confirmBox('Remove the ' + r.planned.length + ' planned supplier payment' + (r.planned.length > 1 ? 's' : '') + ' for ' + r.x.name + ' (USD ' + fmt(r.pl) + ')? It is paid through Fixed payments.', async () => { for (const p of r.planned) await del('payments', p.id, 'payment removed — ' + r.x.name + ' is paid as fixed'); });
    const free = G.data.fixed_master.filter(m => m.active !== false && !m.supplier_id).sort((a, b) => (a.description || '').localeCompare(b.description || ''));
    const doLink = async () => { const m = G.data.fixed_master.find(x => x.id === add.m); if (!m || !add.sup) return; await save('fixed_master', { ...m, supplier_id: add.sup }, 'recurring: ' + m.description + ' pays AP ' + (s.supMap[add.sup] || {}).name); setAdd({ m: '', sup: '' }); };
    const due = m => m.frequency === 'quarterly' ? 'quarterly, day ' + m.due_day : m.due_day === 'last' ? 'month end' : m.due_day ? 'day ' + m.due_day : 'no day';
    return html`<div class="page">
      <header class="pg-head"><div><p class="eyebrow">Fixed payments · payables</p><h1>Suppliers paid as fixed</h1><p class="lede">These suppliers are in the payables list but are paid through Fixed payments, so they are kept off Supplier payments — no division can allocate them a second time. ${cut ? 'Their fixed payments count in the cash balance when due by ' + fmtDate(cut, true) + '.' : ''}</p></div></header>
      <div class="tiles four">
        <${Tile} label="Suppliers" value=${rows.length} sub=${G.data.fixed_master.filter(m => m.active !== false && m.supplier_id && paid[m.supplier_id]).length + ' recurring fixed payments'} />
        <${Tile} label="Outstanding in payables" value=${fmt(T.out)} sub="USD, as per the payables list" />
        <${Tile} label=${cut ? 'Fixed, next ' + C.T.fixDays + ' days' : 'Fixed in the period'} value=${fmt(T.counted)} sub="USD counted in the cash balance" tone="out" />
        <${Tile} label="Also planned on Supplier payments" value=${fmt(T.pl)} sub=${T.pl ? 'would be paid twice — remove' : 'none — no double allocation'} tone=${T.pl ? 'warnt' : ''} />
      </div>
      <${Section} title="Suppliers paid through Fixed payments" sub=${'Outstanding is the supplier\'s balance in the payables list; the fixed payments are what Finance pays them. ' + (ed ? 'Unlink an item to send the supplier back to Supplier payments.' : L.fixedBlock(c, s) ? 'Links change on Fixed payments (' + L.fixedBlock(c, s) + ').' : '')}>
        <${ViewBar} cols=${ACOLS} v=${av} setV=${setAv} shown=${ashown.length} total=${rows.length} />
        <div class="scroll"><table class="tbl"><thead><${HeadRow} cols=${ACOLS} rows=${rows} v=${av} setV=${setAv} /></thead><tbody>
          ${ashown.map(r => html`<tr key=${r.x.id} data-id=${r.x.id} class=${r.pl ? 'over' : ''}>
            <td><b>${r.x.name}</b><div class="muted small">${r.x.id} · ${(s.lineMap[r.x.line_id] || {}).name || 'no 13-week line'}</div></td>
            <td class="small">${deptName(L.supplierDept(r.x, s.lineMap)) || '—'}</td>
            <td class="r">${fmt(r.x.total_usd)}</td>
            <td class="r">${r.over92 ? fmt(r.over92) : ''}</td>
            <td>${r.masters.map(m => html`<div class="apitem"><div>${m.description}<div class="muted small">${m.currency} ${fmt(m.amount)} · ${due(m)}</div></div>${ed ? html`<button class="lnk" title="Stop treating this supplier as paid through this fixed payment" onClick=${() => confirmBox('Unlink "' + m.description + '" from ' + r.x.name + '?' + (r.masters.length === 1 ? ' The supplier goes back to Supplier payments.' : ''), () => unlink(m))}>Unlink</button>` : ''}</div>`)}</td>
            <td class="r">${fmt(r.counted)}</td>
            <td class="small">${r.next ? fmtDate(r.next) : '—'}</td>
            <td class="r">${r.pl ? html`<span class="neg b">${fmt(r.pl)}</span>${ed ? html` <button class="btn sm" onClick=${() => removePlanned(r)}>Remove</button>` : ''}` : html`<span class="muted">—</span>`}</td></tr>`)}
          ${!rows.length ? html`<tr><td colspan="8" class="empty">No supplier is linked to a fixed payment. Link one below, or in the Recurring list on Fixed payments.</td></tr>` : ''}
        </tbody>${rows.length ? html`<tfoot><tr><td colspan="2">Total</td><td class="r b">${fmt(T.out)}</td><td></td><td></td><td class="r b">${fmt(T.counted)}</td><td></td><td class="r b">${T.pl ? fmt(T.pl) : '—'}</td></tr></tfoot>` : ''}</table></div>
        ${ed ? html`<div class="inrow mt"><span>Link a fixed payment to a supplier</span><${Sel} value=${add.m} options=${[['', 'Recurring fixed payment…'], ...free.map(m => [m.id, m.description])]} onChange=${v => setAdd({ ...add, m: v })} /><${Sel} value=${add.sup} options=${apOptions('').map((o, i) => i === 0 ? ['', 'Supplier in payables…'] : o)} onChange=${v => setAdd({ ...add, sup: v })} /><button class="btn" disabled=${!add.m || !add.sup} onClick=${doLink}>Link</button></div>` : ''}
      <//>
    </div>`;
  }
  function PagePayables() {
    useG(); const s = S(); const c = ctx(); const st = s.settings; const ss = L.supplierSummary(s); const canUp = L.can(c, 'import_payables');
    const [prev, setPrev] = useState(null); const [busy, setBusy] = useState(''); const [opt, setOpt] = useState({ plans: false, period: false, divisions: true, fx: false });
    const lines = [...G.data.lines].sort((a, b) => (a.sort || 0) - (b.sort || 0));
    const onFile = async file => {
      if (!file) return; setBusy('Reading ' + file.name + '…');
      try { if (!window.XLSX) await window.CAStore.loadScript('vendor/xlsx-0.18.5.core.min.js'); const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array' }); const P = L.parsePayables(window.XLSX, wb, file.name); if (!P.suppliers.length) throw new Error(P.warnings.join(' ') || 'No suppliers found'); const plan = L.planImport(s, P, {}); setPrev({ P, plan, file: file.name, asAt: P.payables_as_at || new Date().toISOString().slice(0, 10) }); const hasPlans = P.receipts.length || P.fixed.length || P.payments.length;
        setOpt({ plans: !!hasPlans && !G.data.payments.length && !G.data.receipts.length && !(st.fixed_confirmed && !L.isAdmin(c)), period: false, divisions: true, fx: false }); }
      catch (e) { toast('Could not read the file: ' + errMsg(e), 'err'); }
      setBusy('');
    };
    const apply = async () => {
      const { P } = prev; const { ops, summary } = L.planImport(s, P, opt); setBusy('Saving…');
      try {
        if (ops.departments.length) { await G.store.upsertMany('departments', ops.departments); await G.store.upsertMany('dept_access', ops.dept_access); }
        if (ops.lines.length) await G.store.upsertMany('lines', ops.lines);
        await G.store.upsertMany('suppliers', ops.suppliers);
        if (opt.plans) {
          await G.store.removeMany('payments', ops.removePayments); await G.store.removeMany('receipts', ops.removeReceipts); await G.store.removeMany('fixed', ops.removeFixed);
          await G.store.upsertMany('receipts', ops.receipts); await G.store.upsertMany('fixed', ops.fixed); await G.store.upsertMany('payments', ops.payments.filter(p => ops.suppliers.some(x => x.id === p.supplier_id)), (i, n) => setBusy('Saving planned payments ' + i + '/' + n));
        }
        const rp = P.report || {};
        const patch = { payables_as_at: L.isISO(prev.asAt) ? prev.asAt : new Date().toISOString().slice(0, 10), payables_note: P.kind === 'system' ? ('System report' + (rp.exported ? ' exported ' + rp.exported : '') + (rp.by ? ' by ' + rp.by : '') + ' · ' + prev.file) : prev.file };
        if (opt.fx && rp.fx_lkr) patch.fx_lkr = rp.fx_lkr;
        if (opt.period && P.period) Object.assign(patch, { period_start: P.period.start, period_end: P.period.end });
        await setSettings(patch, 'payables uploaded: ' + prev.file);
        if (G.mode === 'artifact') G.store.log({ tbl: 'suppliers', op: 'import', row_id: null, detail: prev.file + ': ' + summary.suppliers + ' suppliers', user_name: whoName(actorId()) });
        toast('Payables updated: ' + summary.updated + ' updated, ' + summary.added + ' added' + (summary.cleared ? ', ' + summary.cleared + ' cleared' : '')); setPrev(null);
      } catch (e) { toast('Upload stopped: ' + errMsg(e), 'err'); }
      setBusy('');
    };
    return html`<div class="page">
      <header class="pg-head"><div><p class="eyebrow">Data</p><h1>Payables data</h1><p class="lede">Outstanding balances, ageing and average monthly purchases come from the system's <i>Payables by 13-week line</i> report (Flat list sheet), or the planning workbook of the same name. Uploading a newer one updates the balances and keeps every planned payment and every responsible division.</p></div></header>
      <div class="tiles four">
        <${Tile} label="Payables as at" value=${fmtDate(st.payables_as_at, true)} sub=${st.payables_note || ''} />
        <${Tile} label="Suppliers with a balance" value=${G.data.suppliers.filter(x => +x.total_usd > 0.5).length} sub=${G.data.suppliers.length + ' on file'} />
        <${Tile} label="Outstanding" value=${fmt(sum(G.data.suppliers, 'total_usd'))} sub="USD equivalent" />
        <${Tile} label="Planned against it" value=${fmt(Object.values(ss.planned).reduce((a, b) => a + b, 0))} tone="out" />
      </div>
      ${canUp ? html`<${Section} title="Upload a newer workbook" sub="The system report exported from the Payment Planner (Aged payables › Outstanding by 13-week cash flow line › Excel), or the planning workbook. Columns are found by their headings; the report's own totals are checked before anything is saved.">
        <label class="drop"><input type="file" accept=".xlsx,.xlsm" onChange=${e => { onFile(e.target.files[0]); e.target.value = ''; }} /><span>${busy || 'Choose or drop the .xlsx file'}</span></label>
        ${prev ? html`<div class="preview"><h3>${prev.file} <${Pill} k=${prev.P.kind === 'system' ? 'ok' : ''}>${prev.P.kind === 'system' ? 'System payables report' : 'Planning workbook'}</${Pill}></h3>
          ${prev.P.report ? html`<p class="muted small">${[prev.P.report.as_at ? 'BC aged payables as of ' + fmtDate(prev.P.report.as_at, true) : '', prev.P.report.fx_lkr ? 'LKR ' + fmt(prev.P.report.fx_lkr, 2) + ' per USD' : '', prev.P.report.exported ? 'exported ' + prev.P.report.exported + (prev.P.report.by ? ' by ' + prev.P.report.by : '') : ''].filter(Boolean).join(' · ')}</p>` : ''}
          ${prev.P.check ? html`<div class=${'chk-box ' + (prev.P.check.ok ? 'ok' : 'bad')}><b>${prev.P.check.ok ? '✓ Agrees with the report\'s own totals' : '✗ Does not agree with the report\'s own totals — check before applying'}</b>: ${prev.P.check.readN} suppliers, USD ${fmt(prev.P.check.readTotal, 2)} read${prev.P.check.total != null ? ' vs USD ' + fmt(prev.P.check.total, 2) + ' (' + (prev.P.check.n ?? '—') + ' suppliers) in the report' : ''}.
            ${prev.P.check.lines.filter(l => !l.ok).map(l => html`<div class="small neg">${l.name}: read ${l.readN} / USD ${fmt(l.readTotal, 2)}, report ${l.n ?? '—'} / USD ${fmt(l.total, 2)}</div>`)}
            ${prev.P.check.lc ? html`<div class="small muted">Not in the plan (settled through LC, as in the report): ${prev.P.check.lc.n || prev.P.check.lc.names.length} supplier(s), USD ${fmt(prev.P.check.lc.total)} — ${prev.P.check.lc.names.join(', ')}</div>` : ''}</div>` : ''}
          <p>${prev.plan.summary.suppliers} suppliers · USD ${fmt(prev.plan.summary.total)} outstanding — ${prev.plan.summary.updated} updated, ${prev.plan.summary.added} new${prev.plan.summary.cleared ? ', ' + prev.plan.summary.cleared + ' no longer listed (balance set to 0, plans kept)' : ''}${prev.plan.summary.newLines ? ', ' + prev.plan.summary.newLines + ' new 13-week line(s)' : ''}. </p>
          <label class="inrow">Payables as at <input type="date" value=${prev.asAt} onChange=${e => setPrev({ ...prev, asAt: e.target.value })} />${prev.P.payables_as_at ? '' : html`<span class="muted small">(no date in the file name — check it)</span>`}</label>
          ${!prev.P.hasDivision ? html`<p class="small muted">No Division column in this file — every supplier keeps the responsible division set in the app${prev.plan.summary.added ? '; the ' + prev.plan.summary.added + ' new supplier(s) start on their line\'s default division' : ''}.</p>` : ''}
          ${prev.P.report && prev.P.report.fx_lkr && Math.abs(prev.P.report.fx_lkr - (+st.fx_lkr || 0)) > 0.0001 ? html`<label class="chk"><input type="checkbox" checked=${opt.fx} disabled=${!L.can(c, 'period')} onChange=${e => setOpt({ ...opt, fx: e.target.checked })} /> Use the report's rate — LKR ${fmt(prev.P.report.fx_lkr, 2)} per USD (the app uses ${fmt(st.fx_lkr, 2)})</label>` : ''}
          ${prev.P.hasDivision ? html`<label class="chk"><input type="checkbox" checked=${opt.divisions} onChange=${e => setOpt({ ...opt, divisions: e.target.checked })} /> Take the responsible division from the workbook's Division column${(() => { const p = L.planImport(s, prev.P, { divisions: true }).summary; return p.divChanged ? ' — ' + p.divChanged + ' supplier' + (p.divChanged > 1 ? 's' : '') + ' change (' + Object.entries(p.divMoves).map(([d, n]) => n + ' to ' + (deptName(d) === d ? ((prev.P.departments.find(x => x.id === d) || {}).name || d) : deptName(d))).join(', ') + ')' + (p.newDepts.length ? '; new division' + (p.newDepts.length > 1 ? 's ' : ' ') + p.newDepts.join(', ') + ' added with default access' : '') : ' — no changes'; })()}. Untick to keep what admins set in the app.</label>` : ''}
          ${prev.P.receipts.length || prev.P.fixed.length || prev.P.payments.length ? html`<label class="chk"><input type="checkbox" checked=${opt.plans} disabled=${st.fixed_confirmed && !L.isAdmin(c) && prev.P.fixed.length} onChange=${e => setOpt({ ...opt, plans: e.target.checked })} /> Also replace ${[prev.P.receipts.length ? 'receipts (' + prev.P.receipts.length + ')' : '', prev.P.fixed.length ? 'fixed payments (' + prev.P.fixed.length + ')' : '', prev.P.payments.length ? 'planned payments (' + prev.P.payments.length + ')' : ''].filter(Boolean).join(', ')} with the workbook's — the current ones of those kinds are deleted${st.fixed_confirmed && !L.isAdmin(c) && prev.P.fixed.length ? ' (reopen the fixed payments first)' : ''}</label>`
            : html`<p class="small muted">Receipts, fixed payments and planned payments are not in this file and stay as they are.</p>`}
          ${prev.P.period ? html`<label class="chk"><input type="checkbox" checked=${opt.period} onChange=${e => setOpt({ ...opt, period: e.target.checked })} /> Use the workbook's period (${fmtDate(prev.P.period.start, true)} – ${fmtDate(prev.P.period.end, true)})</label>` : ''}
          ${prev.P.warnings.length ? html`<p class="neg">${prev.P.warnings.join(' ')}</p>` : ''}
          <div class="row-end"><button class="btn" onClick=${() => setPrev(null)}>Cancel</button><button class="btn primary" disabled=${!!busy} onClick=${apply}>${busy || 'Apply the upload'}</button></div></div>` : ''}
      <//>` : ''}
      <${Section} title="By responsible division" sub="Who plans each supplier's payments — from the workbook's Division column; admins change it in Users & access › Responsible division or on Supplier payments.">
        <div class="scroll"><table class="tbl"><thead><tr><th>Division</th><th class="r">Suppliers with a balance</th><th class="r">Critical</th><th class="r">Outstanding</th><th class="r">Avg / month</th><th class="r">Planned</th><th class="r">Left</th></tr></thead><tbody>
          ${[...G.data.departments].sort((a, b) => (a.sort || 0) - (b.sort || 0)).map(d => { const rs = G.data.suppliers.filter(x => L.supplierDept(x, s.lineMap) === d.id); if (!rs.length) return ''; const pl = rs.reduce((a2, x) => a2 + (ss.planned[x.id] || 0), 0); return html`<tr><td>${d.name}</td><td class="r">${rs.filter(x => +x.total_usd > 0.5).length}</td><td class="r">${rs.filter(x => x.critical_rank).length}</td><td class="r">${fmt(sum(rs, 'total_usd'))}</td><td class="r">${fmt(sum(rs, 'avg_monthly_usd'))}</td><td class="r">${fmt(pl)}</td><td class="r b">${fmt(sum(rs, 'total_usd') - pl)}</td></tr>`; })}
        </tbody></table></div>
      <//>
      <${Section} title="By 13-week line" sub="The line's default division is used only for suppliers without one (Users & access › Responsible division).">
        <div class="scroll"><table class="tbl"><thead><tr><th>13-week line</th><th>Default division</th><th class="r">Suppliers</th><th class="r">Critical</th><th class="r">Outstanding</th><th class="r">Avg / month</th><th class="r">Planned</th><th class="r">Left</th></tr></thead><tbody>
          ${lines.map(l => { const r = ss.byLine[l.id] || { n: 0, out: 0, pl: 0, crit: 0 }; const av = sum(G.data.suppliers.filter(x => x.line_id === l.id), 'avg_monthly_usd'); return html`<tr><td>${l.name}</td><td>${deptName(l.department_id)}</td><td class="r">${r.n}</td><td class="r">${r.crit}</td><td class="r">${fmt(r.out)}</td><td class="r">${fmt(av)}</td><td class="r">${fmt(r.pl)}</td><td class="r b">${fmt(r.out - r.pl)}</td></tr>`; })}
        </tbody><tfoot><tr><td colspan="4">Total</td><td class="r">${fmt(sum(G.data.suppliers, 'total_usd'))}</td><td class="r">${fmt(sum(G.data.suppliers, 'avg_monthly_usd'))}</td><td class="r">${fmt(Object.values(ss.planned).reduce((a, b) => a + b, 0))}</td><td class="r b">${fmt(sum(G.data.suppliers, 'total_usd') - Object.values(ss.planned).reduce((a, b) => a + b, 0))}</td></tr></tfoot></table></div>
      <//>
    </div>`;
  }

  // ------------------------------------------------------------------ pages: Activity
  function PageActivity() {
    useG(); const [t, setT] = useState('all'); const rows = G.data.audit.filter(a => t === 'all' || a.tbl === t).slice(0, 300);
    const label = { payments: 'Supplier payment', receipts: 'Receipt', fixed: 'Fixed payment', settings: 'Settings', suppliers: 'Suppliers', app_users: 'User', dept_access: 'Page access', departments: 'Department', lines: '13-week line', fixed_master: 'Recurring item' };
    return html`<div class="page"><header class="pg-head"><div><p class="eyebrow">Audit</p><h1>Activity</h1><p class="lede">Every change, newest first.${G.mode === 'supabase' ? ' Written by the database itself, so it cannot be edited from the app.' : ' (In the Claude test the app writes this list.)'}</p></div></header>
      <${Section} title=${rows.length + ' changes'} actions=${html`<${Sel} value=${t} options=${[['all', 'Everything'], ...Object.entries(label)]} onChange=${setT} />`}>
        <div class="scroll"><table class="tbl"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Change</th><th>Detail</th></tr></thead><tbody>
          ${rows.map(a => html`<tr><td class="nowrap">${a.at ? fmtDate(a.at.slice(0, 10), true) + ' ' + a.at.slice(11, 16) : ''}</td><td>${a.user_name || whoName(a.user_id)}</td><td>${label[a.tbl] || a.tbl}</td><td>${a.op}</td><td class="small">${typeof a.detail === 'string' ? a.detail : a.detail ? describe(a.detail) : (a.row_id || '')}</td></tr>`)}
          ${!rows.length ? html`<tr><td colspan="5" class="empty">Nothing yet.</td></tr>` : ''}</tbody></table></div><//></div>`;
  }
  function describe(d) { if (!d || typeof d !== 'object') return String(d || ''); const n = d.new || d, o = d.old || {}; const keys = Object.keys(n).filter(k => !['updated_at', 'updated_by'].includes(k) && JSON.stringify(n[k]) !== JSON.stringify(o[k])); return (n.name || n.description || n.supplier_id || n.id || '') + (keys.length ? ' — ' + keys.slice(0, 5).map(k => k + ': ' + (o[k] === undefined ? '' : JSON.stringify(o[k]) + ' → ') + JSON.stringify(n[k])).join('; ') : ''); }

  // ------------------------------------------------------------------ pages: Users & access
  function PageAdmin() {
    useG(); const [tab, setTab] = useState('users');
    return html`<div class="page"><header class="pg-head"><div><p class="eyebrow">Admin</p><h1>Users & access</h1><p class="lede">Create users, put each in a department, and choose which pages each department and each user can see, and what they can do there.${G.mode === 'artifact' ? ' In this Claude test, people are recognised by their claude.ai account; email and password sign-in starts when the app runs on Supabase.' : ''}</p></div></header>
      <div class="tabs" role="tablist">${[['users', 'Users'], ['pages', 'Page access'], ['depts', 'Departments'], ['lines', 'Responsible division'], ['backup', 'Backup']].map(([k, v]) => html`<button role="tab" aria-selected=${tab === k} class=${tab === k ? 'on' : ''} onClick=${() => setTab(k)}>${v}</button>`)}</div>
      ${tab === 'users' ? html`<${AdminUsers} />` : tab === 'pages' ? html`<${AdminPages} />` : tab === 'depts' ? html`<${AdminDepts} />` : tab === 'lines' ? html`<${AdminResp} />` : html`<${AdminBackup} />`}</div>`;
  }
  function accessSummary(u) { const s = S(); const c = { user: u, owner: false, access: s.accessMap }; return L.PAGES.filter(p => p.id !== 'admin' && !p.derived).map(p => ({ p, l: L.level(c, p.id) })); }
  function AdminUsers() {
    useG(); const [edit, setEdit] = useState(null); const users = [...G.data.app_users].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    const call = async (action, payload, okMsg) => { try { const r = await G.store.admin(action, payload); try { G.data.app_users = await G.store.list('app_users'); emit(); } catch (e) { /* the live update will follow */ } toast(r && r.note ? r.note : okMsg); return true; } catch (e) { toast(errMsg(e), 'err'); return false; } };
    return html`<${Section} title=${users.length + ' users'} sub=${G.mode === 'supabase' ? 'Each user signs in with their email and the password you set; they can change it under "My account".' : 'Link each user to their claude.ai account so the app knows them when they open it. "View as" shows the app exactly as that user sees it.'}
      actions=${html`<button class="btn primary" onClick=${() => setEdit({ id: null, name: '', email: '', department_id: 'finance', role: 'member', active: true, pages: {}, actions: {}, claude_id: null })}>+ New user</button>`}>
      <div class="scroll"><table class="tbl"><thead><tr><th>Name</th><th>Email</th><th>Department</th><th>Role</th><th>Pages</th><th>Status</th><th></th></tr></thead><tbody>
        ${users.map(u => html`<tr class=${u.active === false ? 'off' : ''}><td><b>${u.name || '—'}</b>${G.mode === 'artifact' ? html`<div class="muted small">${u.claude_id ? (u.claude_id === G.claudeId ? 'linked · you' : 'linked to a claude.ai account') : 'not linked yet'}</div>` : ''}</td><td>${u.email}</td><td>${deptName(u.department_id)}</td><td>${u.role === 'admin' ? html`<${Pill} k="ok">Admin</${Pill}>` : 'Member'}</td>
          <td class="small">${u.role === 'admin' ? 'everything' : accessSummary(u).filter(x => x.l !== 'hidden').map(x => x.p.name + (x.l === 'edit' ? ' ✎' : '')).join(', ')}${Object.keys(u.pages || {}).length || Object.keys(u.actions || {}).length ? html` <${Pill} k="warn">customised</${Pill}>` : ''}</td>
          <td>${u.active === false ? html`<${Pill} k="bad">Disabled</${Pill}>` : html`<${Pill} k="ok">Active</${Pill}>`}</td>
          <td class="nowrap"><button class="btn sm" onClick=${() => setEdit({ ...u })}>Edit</button> <button class="btn sm" onClick=${() => { G.viewAs = u.id; emit(); go('dashboard'); }}>View as</button>
            <button class="btn sm" onClick=${() => call('set_active', { id: u.id, active: u.active === false }, u.active === false ? 'User enabled' : 'User disabled')}>${u.active === false ? 'Enable' : 'Disable'}</button></td></tr>`)}
        ${!users.length ? html`<tr><td colspan="7" class="empty">No users yet. Until you add some, only ${G.mode === 'artifact' ? 'you (the owner)' : 'admins'} can change anything.</td></tr>` : ''}</tbody></table></div>
      ${edit ? html`<${UserDialog} u=${edit} onClose=${() => setEdit(null)} call=${call} />` : ''}<//>`;
  }
  function UserDialog({ u, onClose, call }) {
    const [f, setF] = useState({ ...u, pages: { ...(u.pages || {}) }, actions: { ...(u.actions || {}) }, password: '' }); const isNew = !u.id;
    const [hits, setHits] = useState([]); const [pq, setPq] = useState(''); const [profileName, setProfileName] = useState('');
    useEffect(() => { if (G.mode === 'artifact' && f.claude_id) G.store.profiles([f.claude_id]).then(p => setProfileName((p[f.claude_id] || {}).name || '')); }, [f.claude_id]);
    const deps = G.data.departments.slice().sort((a, b) => (a.sort || 0) - (b.sort || 0));
    const okEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email || ''); const okPw = !(G.mode === 'supabase' && isNew) || (f.password || '').length >= 8;
    const gen = () => { const a = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'; const r = new Uint32Array(12); crypto.getRandomValues(r); setF({ ...f, password: [...r].map(x => a[x % a.length]).join('') }); };
    const deptLevel = p => { const row = S().accessMap[f.department_id || L.GUEST] || {}; return (row.pages || {})[p] || 'hidden'; };
    const deptAct = a => !!(((S().accessMap[f.department_id || L.GUEST] || {}).actions || {})[a]);
    const saveIt = async () => {
      if (isNew) { const ok = await call('create', { email: f.email.trim().toLowerCase(), password: f.password, name: f.name.trim(), department_id: f.department_id || null, role: f.role, claude_id: f.claude_id || null }, 'User created'); if (!ok) return; const created = await waitUser(f.email.trim().toLowerCase()); if (created && (Object.keys(f.pages).length || Object.keys(f.actions).length)) await save('app_users', { ...created, pages: f.pages, actions: f.actions }, 'user access'); onClose(); return; }
      if ((f.email || '') !== (u.email || '')) { if (!await call('set_email', { id: u.id, email: f.email.trim().toLowerCase() }, 'Email changed')) return; }
      const ok = await save('app_users', { ...u, name: f.name.trim(), email: f.email.trim().toLowerCase(), department_id: f.department_id || null, role: f.role, pages: f.pages, actions: f.actions, claude_id: f.claude_id || null }, 'user ' + f.email);
      if (ok && f.password) await call('set_password', { id: u.id, password: f.password }, 'Password changed');
      if (ok) { toast('User saved'); onClose(); }
    };
    return html`<${Dialog} title=${isNew ? 'New user' : 'Edit ' + (u.name || u.email)} onClose=${onClose} wide=${true}>
      <div class="form2">
        <label>Name<input value=${f.name || ''} onInput=${e => setF({ ...f, name: e.target.value })} /></label>
        <label>Email<input type="email" value=${f.email || ''} onInput=${e => setF({ ...f, email: e.target.value })} /></label>
        <label>Department<${Sel} value=${f.department_id || ''} options=${[['', 'No department'], ...deps.map(d => [d.id, d.name])]} onChange=${v => setF({ ...f, department_id: v || null })} /></label>
        <label>Role<${Sel} value=${f.role || 'member'} options=${[['member', 'Member — pages as set below'], ['admin', 'Admin — everything, incl. Users & access']]} onChange=${v => setF({ ...f, role: v })} /></label>
        ${G.mode === 'supabase' ? html`<label class="span2">${isNew ? 'Temporary password (min. 8 characters)' : 'Set a new password (leave empty to keep)'}<div class="inrow"><input value=${f.password} onInput=${e => setF({ ...f, password: e.target.value })} autocomplete="new-password" /><button class="btn" onClick=${gen}>Generate</button><button class="btn" disabled=${!f.password} onClick=${() => { navigator.clipboard && navigator.clipboard.writeText(f.password).then(() => toast('Copied'), () => {}); }}>Copy</button></div></label>`
        : html`<label class="span2">claude.ai account (for this test)<div class="inrow"><input placeholder="Search people in your organisation" value=${pq} onFocus=${async () => setHits(await G.store.search(''))} onInput=${async e => { setPq(e.target.value); setHits(await G.store.search(e.target.value)); }} />${f.claude_id ? html`<button class="btn" onClick=${() => setF({ ...f, claude_id: null })}>Unlink</button>` : ''}</div>
            <span class="muted small">${f.claude_id ? 'Linked to ' + (profileName || 'an account') : 'Not linked'}</span>
            ${hits.length ? html`<div class="hits">${hits.slice(0, 8).map(h => html`<button class="hit" onClick=${() => { setF({ ...f, claude_id: h.id, name: f.name || h.name || '' }); setHits([]); setPq(''); }}>${h.name || 'Someone'}</button>`)}</div>` : ''}</label>`}
      </div>
      ${f.role !== 'admin' ? html`<h4>Pages for this user</h4><p class="muted small">"Department" follows the ${deptName(f.department_id || L.GUEST)} settings in Page access.</p>
        <div class="scroll"><table class="tbl compact"><thead><tr><th>Page</th><th>Department gives</th><th>This user</th></tr></thead><tbody>
          ${L.PAGES.filter(p => p.id !== 'admin' && !p.derived).map(p => html`<tr><td>${p.name}</td><td class="muted">${deptLevel(p.id)}</td><td><${Sel} value=${f.pages[p.id] || ''} options=${[['', 'Department'], ['hidden', 'Hidden'], ['view', 'View'], ['edit', 'Edit']]} onChange=${v => { const pg = { ...f.pages }; if (v) pg[p.id] = v; else delete pg[p.id]; setF({ ...f, pages: pg }); }} /></td></tr>`)}</tbody></table></div>
        <h4>Actions</h4><div class="scroll"><table class="tbl compact"><thead><tr><th>Action</th><th>Department gives</th><th>This user</th></tr></thead><tbody>
          ${L.ACTIONS.map(a => html`<tr><td>${a.name}<div class="muted small">${a.desc}</div></td><td class="muted">${deptAct(a.id) ? 'allowed' : '—'}</td><td><${Sel} value=${f.actions[a.id] === true ? 'yes' : f.actions[a.id] === false ? 'no' : ''} options=${[['', 'Department'], ['yes', 'Allow'], ['no', 'Deny']]} onChange=${v => { const ac = { ...f.actions }; if (v === 'yes') ac[a.id] = true; else if (v === 'no') ac[a.id] = false; else delete ac[a.id]; setF({ ...f, actions: ac }); }} /></td></tr>`)}</tbody></table></div>` : html`<p class="muted">Admins see and change every page, including Users & access.</p>`}
      <div class="row-end">${!isNew ? html`<button class="btn danger" onClick=${() => confirmBox('Delete ' + (u.name || u.email) + '? Their past changes stay in Activity.', async () => { if (await call('delete', { id: u.id }, 'User deleted')) onClose(); })}>Delete user</button>` : ''}<span class="grow"></span>
        <button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${!okEmail || !f.name || !okPw} onClick=${saveIt}>${isNew ? 'Create user' : 'Save'}</button></div>
      ${!okPw ? html`<p class="neg small">Set a temporary password of at least 8 characters.</p>` : ''}<//>`;
  }
  function waitUser(email) { return new Promise(res => { let n = 0; const t = setInterval(() => { const u = G.data.app_users.find(x => (x.email || '').toLowerCase() === email); if (u || ++n > 20) { clearInterval(t); res(u || null); } }, 250); }); }
  function AdminPages() {
    useG(); const s = S(); const deps = [...G.data.departments].sort((a, b) => (a.sort || 0) - (b.sort || 0)).map(d => d.id).concat([L.GUEST]);
    const row = id => s.accessMap[id] || { id, pages: {}, actions: {} };
    const setLevel = (id, p, v) => { const r = row(id); save('dept_access', { id, pages: { ...(r.pages || {}), [p]: v }, actions: r.actions || {} }, 'page access ' + deptName(id) + ' ' + p + ' = ' + v); };
    const setAct = (id, a, v) => { const r = row(id); save('dept_access', { id, pages: r.pages || {}, actions: { ...(r.actions || {}), [a]: v } }, 'action ' + deptName(id) + ' ' + a + ' = ' + v); };
    return html`<${Section} title="Page access by department" sub="Hidden: not in the menu. View: can open, cannot change. Edit: can change. Users can be customised one by one under Users. 'No department' applies to users without a department${G.mode === 'artifact' ? ' and to anyone who opens this test without being on the user list' : ''}.">
      <div class="scroll"><table class="tbl matrix"><thead><tr><th>Page</th>${deps.map(d => html`<th>${deptName(d)}</th>`)}</tr></thead><tbody>
        ${L.PAGES.filter(p => p.id !== 'admin' && !p.derived).map(p => html`<tr><td><b>${p.name}</b><div class="muted small">${p.desc}</div></td>${deps.map(d => html`<td><${Sel} cls=${'lv ' + ((row(d).pages || {})[p.id] || 'hidden')} value=${(row(d).pages || {})[p.id] || 'hidden'} options=${[['hidden', 'Hidden'], ['view', 'View'], ['edit', 'Edit']]} onChange=${v => setLevel(d, p.id, v)} /></td>`)}</tr>`)}
        <tr><td><b>Users & access</b><div class="muted small">Admins only (set a user's role to Admin)</div></td>${deps.map(() => html`<td class="muted">—</td>`)}</tr>
      </tbody></table></div>
      <h3 class="mt">What they can do</h3>
      <div class="scroll"><table class="tbl matrix"><thead><tr><th>Action</th>${deps.map(d => html`<th>${deptName(d)}</th>`)}</tr></thead><tbody>
        ${L.ACTIONS.map(a => html`<tr><td><b>${a.name}</b><div class="muted small">${a.desc}</div></td>${deps.map(d => html`<td class="c"><input type="checkbox" aria-label=${a.name + ' — ' + deptName(d)} checked=${!!((row(d).actions || {})[a.id])} onChange=${e => setAct(d, a.id, e.target.checked)} /></td>`)}</tr>`)}
      </tbody></table></div><//>`;
  }
  function AdminDepts() {
    useG(); const deps = [...G.data.departments].sort((a, b) => (a.sort || 0) - (b.sort || 0)); const [name, setName] = useState('');
    return html`<${Section} title="Departments (divisions)" sub="Rename freely. A department can be removed once no user, line default or supplier uses it.">
      <div class="scroll"><table class="tbl edit"><thead><tr><th>Name</th><th class="r">Users</th><th class="r">Line defaults</th><th class="r">Suppliers</th><th></th></tr></thead><tbody>
        ${deps.map(d => { const nu = G.data.app_users.filter(u => u.department_id === d.id).length, nl = G.data.lines.filter(l => l.department_id === d.id).length, ns = G.data.suppliers.filter(x => x.department_id === d.id).length; return html`<tr><td><${Txt} value=${d.name} onCommit=${v => v && save('departments', { ...d, name: v }, 'department renamed')} /></td><td class="r">${nu}</td><td class="r">${nl}</td><td class="r">${ns}</td>
          <td>${nu || nl || ns ? html`<span class="muted small">in use</span>` : html`<button class="icon" aria-label="Remove" onClick=${() => confirmBox('Remove ' + d.name + '?', async () => { await del('departments', d.id, 'department ' + d.name); await del('dept_access', d.id); })}>🗑</button>`}</td></tr>`; })}
      </tbody></table></div>
      <div class="inrow mt"><input placeholder="New department name" value=${name} onInput=${e => setName(e.target.value)} /><button class="btn primary" disabled=${!name.trim()} onClick=${async () => { const id = L.slug(name) || L.uid('d'); if (G.data.departments.some(d => d.id === id)) { toast('That department exists', 'err'); return; } await save('departments', { id, name: name.trim(), sort: deps.length + 1 }, 'department added'); await save('dept_access', { id, pages: { dashboard: 'view' }, actions: {} }); setName(''); }}>Add department</button></div><//>`;
  }
  function AdminResp() {
    useG(); const s = S(); const lines = [...G.data.lines].sort((x, y) => (x.sort || 0) - (y.sort || 0)); const depts = [...G.data.departments].sort((x, y) => (x.sort || 0) - (y.sort || 0));
    const [q, setQ] = useState(''); const [fl, setFl] = useState(''); const [fd, setFd] = useState(''); const [bal, setBal] = useState(true); const [sel, setSel] = useState({}); const [to, setTo] = useState(depts[0] && depts[0].id); const [busy, setBusy] = useState(false);
    const opts = depts.map(d => [d.id, d.name]); const ql = q.trim().toLowerCase();
    const rows = G.data.suppliers.filter(x => (!fl || x.line_id === fl) && (!fd || (L.supplierDept(x, s.lineMap) || '_none') === fd) && (!bal || +x.total_usd > 0.5 || x.manual) && (!ql || (x.name || '').toLowerCase().includes(ql) || (x.id || '').toLowerCase().includes(ql)))
      .sort((x, y) => ((s.lineMap[x.line_id] || {}).sort || 99) - ((s.lineMap[y.line_id] || {}).sort || 99) || (x.sort || 0) - (y.sort || 0));
    const nSel = rows.filter(x => sel[x.id]).length; const allOn = rows.length && rows.every(x => sel[x.id]);
    const setOne = (x, v) => save('suppliers', { ...x, department_id: v || null }, 'responsible division: ' + x.name + ' → ' + (v ? deptName(v) : 'line default'));
    const bulk = async () => {
      const pick = rows.filter(x => sel[x.id]); if (!pick.length) return; setBusy(true);
      const upd = pick.map(x => ({ ...x, department_id: to || null })); const prev = G.data.suppliers;
      G.data.suppliers = G.data.suppliers.map(x => sel[x.id] && pick.some(p => p.id === x.id) ? { ...x, department_id: to || null } : x); emit();
      try { await G.store.upsertMany('suppliers', upd); if (G.mode === 'artifact') G.store.log({ tbl: 'suppliers', op: 'responsible', row_id: null, detail: pick.length + ' suppliers → ' + (to ? deptName(to) : 'line default'), user_name: whoName(actorId()) }); toast(pick.length + ' supplier' + (pick.length > 1 ? 's' : '') + ' moved to ' + (to ? deptName(to) : 'line default')); setSel({}); }
      catch (e) { G.data.suppliers = prev; emit(); toast('Not saved: ' + errMsg(e), 'err'); }
      setBusy(false);
    };
    const [imp, setImp] = useState(null);
    const readDiv = async file => {
      try { if (!window.XLSX) await window.CAStore.loadScript('vendor/xlsx-0.18.5.core.min.js'); const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array' }); const P = L.parsePayables(window.XLSX, wb, file.name);
        if (!P.hasDivision) throw new Error('This file has no Division column (the system report does not carry divisions — use the planning workbook)'); setImp({ file: file.name, P, plan: L.planDivisions(s, P) }); }
      catch (e) { toast('Could not read divisions: ' + errMsg(e), 'err'); }
    };
    const applyDiv = async () => {
      const { plan } = imp; setBusy(true);
      try { if (plan.departments.length) { await G.store.upsertMany('departments', plan.departments); await G.store.upsertMany('dept_access', plan.access); }
        if (plan.changes.length) await G.store.upsertMany('suppliers', plan.changes.map(ch => ch.row));
        if (G.mode === 'artifact') G.store.log({ tbl: 'suppliers', op: 'responsible', row_id: null, detail: 'divisions from ' + imp.file + ': ' + plan.changes.length + ' changed', user_name: whoName(actorId()) });
        toast(plan.changes.length + ' responsible division' + (plan.changes.length === 1 ? '' : 's') + ' updated from ' + imp.file); setImp(null); }
      catch (e) { toast('Not saved: ' + errMsg(e), 'err'); }
      setBusy(false);
    };
    const tally = {}; G.data.suppliers.filter(x => +x.total_usd > 0.5 || x.manual).forEach(x => { const d = L.supplierDept(x, s.lineMap) || '_none'; tally[d] = tally[d] || { n: 0, out: 0 }; tally[d].n++; tally[d].out += +x.total_usd || 0; });
    return html`<div class="page">
      <${Section} title="Responsible division by supplier" sub="Who plans each supplier's payments. It comes from the Division column of the payables workbook and can be changed here (or on Supplier payments). Users plan only their own division's suppliers unless their department may plan every line."
        actions=${html`<label class="btn">⬆ Import divisions from a workbook<input type="file" accept=".xlsx,.xlsm" hidden onChange=${e => { e.target.files[0] && readDiv(e.target.files[0]); e.target.value = ''; }} /></label>`}>
        ${imp ? html`<div class="preview"><h3>${imp.file}</h3>
          <p>${imp.plan.withDivision} suppliers with a Division — <b>${imp.plan.changes.filter(ch => ch.moved).length}</b> move to another division${imp.plan.changes.some(ch => ch.moved) ? ' (' + Object.entries(imp.plan.changes.filter(ch => ch.moved).reduce((m, ch) => { m[ch.to] = (m[ch.to] || 0) + 1; return m; }, {})).map(([d, n]) => n + ' to ' + (s.deptMap[d] ? deptName(d) : ((imp.plan.departments.find(x => x.id === d) || {}).name || d))).join(', ') + ')' : ''}${imp.plan.changes.some(ch => !ch.moved) ? '; ' + imp.plan.changes.filter(ch => !ch.moved).length + ' keep the same division, now recorded per supplier' : ''}${imp.plan.departments.length ? '; new division' + (imp.plan.departments.length > 1 ? 's ' : ' ') + imp.plan.departments.map(d => d.name).join(', ') + ' added with default access' : ''}${imp.plan.missing.length ? '; ' + imp.plan.missing.length + ' supplier(s) in the file are not in the app (upload the payables first)' : ''}.</p>
          ${imp.plan.changes.some(ch => ch.moved) ? html`<div class="scroll" style="max-height:220px"><table class="tbl compact"><thead><tr><th>Supplier</th><th>From</th><th>To</th></tr></thead><tbody>${imp.plan.changes.filter(ch => ch.moved).map(ch => html`<tr><td>${ch.row.name}</td><td class="muted">${deptName(ch.from)}</td><td>${s.deptMap[ch.to] ? deptName(ch.to) : ((imp.plan.departments.find(x => x.id === ch.to) || {}).name || ch.to)}</td></tr>`)}</tbody></table></div>` : ''}
          <div class="row-end"><button class="btn" onClick=${() => setImp(null)}>Cancel</button><button class="btn primary" disabled=${busy || (!imp.plan.changes.length && !imp.plan.departments.length)} onClick=${applyDiv}>${busy ? 'Saving…' : 'Apply ' + imp.plan.changes.length + ' change' + (imp.plan.changes.length === 1 ? '' : 's')}</button></div></div>` : ''}
        <div class="tiles four">${depts.filter(d => tally[d.id]).map(d => html`<button class="tile tbtn" onClick=${() => setFd(fd === d.id ? '' : d.id)} aria-pressed=${fd === d.id}><div class="t-label">${d.name}</div><div class="t-val">${tally[d.id].n}</div><div class="t-sub">USD ${fmt(tally[d.id].out)} outstanding</div></button>`)}</div>
        <div class="toolbar mt">
          <input class="search" type="search" placeholder="Search supplier or vendor no." value=${q} onInput=${e => setQ(e.target.value)} />
          <${Sel} value=${fl} options=${[['', 'All 13-week lines'], ...lines.map(l => [l.id, l.name])]} onChange=${setFl} />
          <${Sel} value=${fd} options=${[['', 'All divisions'], ...opts, ['_none', 'No division']]} onChange=${setFd} />
          <label class="chk"><input type="checkbox" checked=${bal} onChange=${e => setBal(e.target.checked)} /> With a balance</label>
          <span class="grow"></span>
          <span class="muted small">${nSel ? nSel + ' selected' : rows.length + ' suppliers'}</span>
          <${Sel} value=${to || ''} options=${[...opts, ['', 'Line default']]} onChange=${setTo} />
          <button class="btn primary" disabled=${!nSel || busy} onClick=${bulk}>${busy ? 'Saving…' : 'Move selected'}</button>
        </div>
        <div class="scroll mt" style="max-height:60vh"><table class="tbl edit"><thead><tr><th><input type="checkbox" aria-label="Select all shown" checked=${!!allOn} onChange=${e => { const n = { ...sel }; rows.forEach(x => { if (e.target.checked) n[x.id] = true; else delete n[x.id]; }); setSel(n); }} /></th><th>Supplier</th><th>13-week line</th><th>Category</th><th class="r">Outstanding</th><th>Responsible division</th></tr></thead><tbody>
          ${rows.map(x => html`<tr key=${x.id} data-id=${x.id}><td><input type="checkbox" aria-label=${'Select ' + x.name} checked=${!!sel[x.id]} onChange=${e => { const n = { ...sel }; if (e.target.checked) n[x.id] = true; else delete n[x.id]; setSel(n); }} /></td>
            <td><b>${x.name}</b><div class="muted small">${x.id}${x.critical_rank ? ' · critical ' + x.critical_rank : ''}</div></td><td class="small">${(s.lineMap[x.line_id] || {}).name || '—'}</td><td class="small muted">${x.category || ''}</td><td class="r">${fmt(x.total_usd)}</td>
            <td><${Sel} cls="resp" value=${x.department_id || ''} options=${[['', 'Line default (' + deptName((s.lineMap[x.line_id] || {}).department_id) + ')'], ...opts]} onChange=${v => setOne(x, v)} /></td></tr>`)}
          ${!rows.length ? html`<tr><td colspan="6" class="empty">No suppliers match.</td></tr>` : ''}</tbody></table></div>
      <//>
      <${Section} title="Default division for each 13-week line" sub="Used only for suppliers that have no division of their own (for example a newly listed supplier without one).">
        <div class="scroll"><table class="tbl edit"><thead><tr><th>13-week line</th><th>Default division</th><th class="r">Suppliers</th><th>Responsible divisions on this line</th></tr></thead><tbody>
          ${lines.map(l => { const rs = G.data.suppliers.filter(x => x.line_id === l.id); const m = {}; rs.forEach(x => { const d = L.supplierDept(x, s.lineMap) || '_none'; m[d] = (m[d] || 0) + 1; });
            return html`<tr><td>${l.name}</td><td><${Sel} value=${l.department_id || ''} options=${[['', '—'], ...opts]} onChange=${v => save('lines', { ...l, department_id: v || null }, 'line default ' + l.name + ' → ' + v)} /></td><td class="r">${rs.length}</td><td class="small">${Object.entries(m).sort((p, r) => r[1] - p[1]).map(([d, n]) => deptName(d) + ' ' + n).join(' · ')}</td></tr>`; })}
        </tbody></table></div><//></div>`;
  }

  // Backup: everything except users and the activity log, as one JSON file — also how test data moves to Supabase
  // Backup: every table, users and the whole activity log, read fresh from the database. In the Claude test a backup from
  // the live app can replace the test data (an exact copy, timestamps kept) and is checked against the figures saved in it.
  const BACKUP_TABLES = ['departments', 'dept_access', 'lines', 'suppliers', 'receipts', 'fixed', 'fixed_master', 'payments', 'settings'];
  const backupFigures = (S, today) => { const C = L.compute(L.indexState({ ...S, today })); const T = C.T; return { as_of: today, closing: L.r2(T.closing), low: L.r2(T.low), low_date: T.lowDate, receipts: L.r2(T.rec), fixed: L.r2(T.fix), supplier_payments: L.r2(T.pay), outstanding: L.r2((S.suppliers || []).reduce((x, s) => x + (+s.total_usd || 0), 0)) }; };
  function AdminBackup() {
    useG(); const [busy, setBusy] = useState(''); const [file, setFile] = useState(null); const [opt, setOpt] = useState({ replace: true, users: true, audit: false }); const [done, setDone] = useState(null);
    const test = G.mode === 'artifact';
    const download = async () => {
      setBusy('Reading every table…');
      try {
        const tables = {}; const meta = r => ({ updated_by: r.updated_by || undefined, updated_at: r.updated_at || undefined });
        for (const t of [...BACKUP_TABLES, 'app_users']) { const rows = await G.store.listAll(t); tables[t] = rows.map(r => ({ ...L.pick(t, r), ...meta(r) })); }
        const audit = (await G.store.listAll('audit')).map(r => L.pick('audit', r)).sort((x, y) => (y.at || '') < (x.at || '') ? -1 : 1);
        const today = L.localToday(); const S0 = { ...Object.fromEntries(BACKUP_TABLES.filter(t => t !== 'settings').map(t => [t, tables[t]])), settings: tables.settings[0] || null };
        const out = { app: 'oceanpick-cash-availability', version: 2, exported_at: new Date().toISOString(), from: G.mode, by: whoName(actorId()), figures: tables.settings[0] ? backupFigures(S0, today) : null, counts: Object.fromEntries([...Object.entries(tables), ['audit', audit]].map(([k, v]) => [k, v.length])), tables: { ...tables, audit } };
        const name = 'Cash_availability_' + (test ? 'test' : 'live') + '_backup_' + today + '_' + new Date().toTimeString().slice(0, 5).replace(':', '') + '.json'; const data = JSON.stringify(out);
        const dl = test ? await window.claude.use('downloads') : null;
        if (dl) await dl.save({ filename: name, data }); else { const el = document.createElement('a'); el.href = URL.createObjectURL(new Blob([data], { type: 'application/json' })); el.download = name; document.body.appendChild(el); el.click(); setTimeout(() => { URL.revokeObjectURL(el.href); el.remove(); }, 1000); }
        toast('Backup downloaded — ' + Object.values(out.counts).reduce((x, n) => x + n, 0) + ' rows');
      } catch (e) { if (!(e && e.code === 'declined')) toast('Backup not saved: ' + errMsg(e), 'err'); }
      setBusy('');
    };
    const pickFile = async f => { try { const j = JSON.parse(await f.text()); if (j.app !== 'oceanpick-cash-availability' || !j.tables) throw new Error('Not a Cash availability backup'); setFile({ name: f.name, j }); setDone(null); setOpt({ replace: test, users: test && !!(j.tables.app_users || []).length, audit: false }); } catch (e) { toast(errMsg(e), 'err'); } };
    const plan = file ? [...BACKUP_TABLES, ...(test && opt.users ? ['app_users'] : []), ...(test && opt.audit ? ['audit'] : [])].filter(t => file.j.tables[t]) : [];
    const restore = async () => {
      try {
        let removed = 0;
        for (const t of plan) {
          let rows = (file.j.tables[t] || []).map(r => ({ ...L.pick(t, r), updated_by: r.updated_by, updated_at: r.updated_at }));
          if (t === 'audit') rows = rows.slice(0, 200).map(r => L.pick('audit', r));
          if (t === 'settings') { if (rows[0]) { setBusy('Settings…'); if (test) await G.store.restoreTable('settings', rows.slice(0, 1), {}); else await G.store.upsert('settings', rows[0]); } continue; }
          if (!rows.length && !(test && opt.replace)) continue;
          setBusy('Restoring ' + t.replace('_', ' ') + ' (' + rows.length + ')…');
          const res = await G.store.restoreTable(t, rows, { replace: test && opt.replace && t !== 'audit', onProgress: (n, m) => setBusy('Restoring ' + t.replace('_', ' ') + ' ' + n + '/' + m) });
          removed += (res && res.removed) || 0;
        }
        if (test) G.store.log({ tbl: 'settings', op: 'restore', row_id: null, detail: file.name + (opt.replace ? ' (replaced the test data, ' + removed + ' rows removed)' : ' (merged)'), user_name: whoName(actorId()) });
        setDone({ name: file.name, figures: file.j.figures || null, removed, replace: test && opt.replace }); setFile(null); toast('Backup restored');
      } catch (e) { toast('Restore stopped: ' + errMsg(e), 'err'); }
      setBusy('');
    };
    // after a restore: the same figures, worked out for the date the backup was taken, should come back
    let check = null;
    if (done && done.figures && S().settings) { const now = backupFigures(S(), done.figures.as_of); const keys = [['closing', 'Closing ' + fmtDate(S().settings.period_end)], ['low', 'Lowest balance'], ['receipts', 'Receipts'], ['fixed', 'Fixed payments counted'], ['supplier_payments', 'Supplier payments'], ['outstanding', 'Payables outstanding']];
      check = keys.map(([k, label]) => ({ label, want: done.figures[k], got: now[k], ok: Math.abs((done.figures[k] || 0) - (now[k] || 0)) < 1 })); }
    const cnt = t => (file.j.tables[t] || []).length;
    return html`<${Section} title="Backup — download all data, copy live into the test" sub=${test ? 'Download everything in this test, or restore a backup taken in the live app to test with a copy of the real data.' : 'Download everything in the live app at any time — every table, the users and the whole activity log — as one file. Restore it in the Claude test to try things out on a copy.'}>
      <div class="stack-btns"><button class="btn primary" disabled=${!!busy} onClick=${download}>${busy && !file ? busy : '⬇ Download all data'}</button>
        <label class="btn">Restore from a backup…<input type="file" accept=".json,application/json" hidden onChange=${e => { e.target.files[0] && pickFile(e.target.files[0]); e.target.value = ''; }} /></label></div>
      <p class="small muted mt">${test ? 'In the live app: Users & access › Backup › Download all data. Bring the file here and choose Restore — the test then holds the same data as live at that moment.' : 'Restoring here only adds or overwrites rows (nothing is deleted) and leaves users and the activity log alone — use it to bring entries made in the Claude test into the live app.'}</p>
      ${file ? html`<div class="preview"><h3>${file.name}</h3>
        <p>From the ${file.j.from === 'artifact' ? 'Claude test' : 'live app'}, ${fmtDate((file.j.exported_at || '').slice(0, 10), true)} ${(file.j.exported_at || '').slice(11, 16)} UTC${file.j.by ? ' by ' + file.j.by : ''}.</p>
        <p class="small">${[...BACKUP_TABLES.filter(t => t !== 'settings'), 'app_users', 'audit'].filter(t => file.j.tables[t]).map(t => cnt(t) + ' ' + ({ dept_access: 'page-access rows', fixed_master: 'recurring items', app_users: 'users', audit: 'activity entries', fixed: 'fixed lines', payments: 'planned payments' }[t] || t)).join(' · ')}</p>
        ${file.j.figures ? html`<p class="small muted">Saved figures (as at ${fmtDate(file.j.figures.as_of, true)}): closing USD ${fmt(file.j.figures.closing)}, lowest USD ${fmt(file.j.figures.low)} on ${fmtDate(file.j.figures.low_date, true)}.</p>` : ''}
        ${test ? html`<div class="form-checks">
          <label class="chk"><input type="checkbox" checked=${opt.replace} onChange=${e => setOpt({ ...opt, replace: e.target.checked })} /> Replace the test data — rows not in the file are deleted, so the test matches the file exactly</label>
          ${(file.j.tables.app_users || []).length ? html`<label class="chk"><input type="checkbox" checked=${opt.users} onChange=${e => setOpt({ ...opt, users: e.target.checked })} /> Users (${cnt('app_users')}) — to test with "View as"; they can't sign in here</label>` : ''}
          ${(file.j.tables.audit || []).length ? html`<label class="chk"><input type="checkbox" checked=${opt.audit} onChange=${e => setOpt({ ...opt, audit: e.target.checked })} /> Activity log — the latest 200 entries (the file keeps all ${cnt('audit')})</label>` : ''}
        </div>` : html`<p class="muted small">Rows with the same id are overwritten; nothing is deleted. Users and the activity log are not restored here.</p>`}
        <div class="row-end"><button class="btn" disabled=${!!busy} onClick=${() => setFile(null)}>Cancel</button><button class="btn primary" disabled=${!!busy} onClick=${() => test && opt.replace ? confirmBox('Replace all data in this test with ' + file.name + '?', restore) : restore()}>${busy || (test && opt.replace ? 'Replace test data' : 'Restore')}</button></div></div>` : ''}
      ${done ? html`<div class="preview"><h3>Restored ${done.name}</h3>${done.replace ? html`<p class="small">${done.removed} test row${done.removed === 1 ? '' : 's'} not in the file removed.</p>` : ''}
        ${check ? html`<div class=${'chk-box ' + (check.every(x => x.ok) ? 'ok' : 'bad')}>${check.every(x => x.ok) ? '✓ Same figures as in the backup (worked out for ' + fmtDate(done.figures.as_of, true) + ').' : 'Some figures differ from the backup — check the list below.'}</div>
          <table class="tbl compact mt"><thead><tr><th>Figure</th><th class="r">In the backup</th><th class="r">Here now</th><th></th></tr></thead><tbody>${check.map(x => html`<tr><td>${x.label}</td><td class="r">${fmt(x.want)}</td><td class="r">${fmt(x.got)}</td><td>${x.ok ? '✓' : html`<span class="neg">differs</span>`}</td></tr>`)}</tbody></table>` : html`<p class="small muted">This backup has no saved figures to compare (made before this version).</p>`}</div>` : ''}<//>`;
  }

  // ------------------------------------------------------------------ setup (empty database)
  function Setup() {
    useG(); const c = ctx(); const [busy, setBusy] = useState(''); const admin = L.isAdmin(c);
    const run = async seed => {
      try {
        const st = G.store; const step = m => setBusy(m);
        step('Departments…'); const extra = (seed.departments || []).filter(d => !L.DEFAULT_DEPARTMENTS.some(x => x.id === d.id));
        await st.upsertMany('departments', [...L.DEFAULT_DEPARTMENTS, ...extra.map((d, i) => ({ id: d.id, name: d.name, sort: L.DEFAULT_DEPARTMENTS.length + i + 1 }))]);
        await st.upsertMany('dept_access', [...L.DEFAULT_ACCESS, ...extra.map(d => ({ id: d.id, pages: { ...L.NEW_DEPT_ACCESS.pages }, actions: { ...L.NEW_DEPT_ACCESS.actions } }))]);
        step('13-week lines…'); await st.upsertMany('lines', seed.lines);
        step('Suppliers…'); await st.upsertMany('suppliers', seed.suppliers);
        step('Receipts and fixed payments…'); await st.upsertMany('receipts', seed.receipts); await st.upsertMany('fixed', seed.fixed);
        await st.upsertMany('fixed_master', seed.fixed_master && seed.fixed_master.length ? seed.fixed_master : [['Loan repayments', 'Loan repayment'], ['Salaries', 'Salaries'], ['Amana Takaful', 'Amana Takaful']].map(([cat, d], i) => ({ id: 'm' + (i + 1), category: cat, description: d, currency: 'USD', amount: null, due_day: null, frequency: 'monthly', active: true, sort: i + 1 })));
        step('Planned payments…'); await st.upsertMany('payments', seed.payments);
        step('Settings…'); await st.upsert('settings', seed.settings);
        toast('Set up — welcome');
      } catch (e) { toast('Set-up stopped: ' + errMsg(e), 'err'); }
      setBusy('');
    };
    const fromBundle = async () => { setBusy('Loading…'); try { const r = await fetch('seed/seed.json'); run(await r.json()); } catch (e) { setBusy(''); toast(errMsg(e), 'err'); } };
    const fromFile = async file => { setBusy('Reading…'); try { if (!window.XLSX) await window.CAStore.loadScript('vendor/xlsx-0.18.5.core.min.js'); const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array' }); const P = L.parsePayables(window.XLSX, wb, file.name); if (!P.suppliers.length) throw new Error('No suppliers found in that workbook'); const today = new Date().toISOString().slice(0, 10);
      run({ departments: P.departments, lines: P.lines, suppliers: P.suppliers, receipts: P.receipts, fixed: P.fixed, payments: P.payments, settings: { id: 'main', period_start: (P.period || {}).start || today, period_end: (P.period || {}).end || L.addDays(today, 61), opening_balance: P.opening || 0, fx_lkr: 330, pay_lag_days: 2, fixed_confirmed: false, require_fixed_first: true, payables_as_at: P.payables_as_at || today, payables_note: file.name, extra_pay_dates: [] } }); } catch (e) { setBusy(''); toast(errMsg(e), 'err'); } };
    return html`<div class="center"><div class="card narrow"><h1>Set up Cash availability</h1>
      ${admin ? html`<p>The database is empty. Start from the Payables by 13-week line workbook${G.mode === 'artifact' ? ' — the one of 27 Nov 2026 is bundled, or upload a newer one' : ' (or run supabase/seed.sql)'}. Departments, default page access and the 13-week lines are created with it.</p>
        <div class="stack-btns">${G.mode === 'artifact' ? html`<button class="btn primary" disabled=${!!busy} onClick=${fromBundle}>Load the 27 Nov 2026 workbook and fixed payment list</button>` : ''}
        <label class="btn">Upload a workbook<input type="file" accept=".xlsx" hidden onChange=${e => e.target.files[0] && fromFile(e.target.files[0])} /></label></div>${busy ? html`<p class="muted">${busy}</p>` : ''}`
      : html`<p>The app hasn't been set up yet. Ask an admin to open it first.</p>`}</div></div>`;
  }

  // ------------------------------------------------------------------ sign-in (Supabase)
  function SignIn() {
    const [f, setF] = useState({ email: '', password: '' }); const [mode, setMode] = useState(G.recovery ? 'recover' : 'in'); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState('');
    const doIn = async e => { e.preventDefault(); setBusy(true); setMsg(''); try { await G.store.signIn(f.email.trim(), f.password); G.session = G.store.session(); await afterSignIn(); } catch (err) { setMsg(errMsg(err)); } setBusy(false); };
    const doReset = async e => { e.preventDefault(); setBusy(true); try { await G.store.resetPassword(f.email.trim()); setMsg('If that email has an account, a reset link is on its way.'); } catch (err) { setMsg(errMsg(err)); } setBusy(false); };
    const doNew = async e => { e.preventDefault(); if (f.password.length < 8) { setMsg('At least 8 characters.'); return; } setBusy(true); try { await G.store.updatePassword(f.password); G.recovery = false; history.replaceState(null, '', location.pathname); toast('Password changed'); G.session = G.store.session(); await afterSignIn(); } catch (err) { setMsg(errMsg(err)); } setBusy(false); };
    return html`<div class="center"><form class="card narrow signin" onSubmit=${mode === 'in' ? doIn : mode === 'forgot' ? doReset : doNew}>
      <div class="brand big"><span class="mark"></span><div><b>Oceanpick</b><span>Cash availability</span></div></div>
      ${mode !== 'recover' ? html`<label>Email<input type="email" autocomplete="username" required value=${f.email} onInput=${e => setF({ ...f, email: e.target.value })} /></label>` : html`<p>Choose a new password.</p>`}
      ${mode !== 'forgot' ? html`<label>${mode === 'recover' ? 'New password' : 'Password'}<input type="password" autocomplete=${mode === 'recover' ? 'new-password' : 'current-password'} required value=${f.password} onInput=${e => setF({ ...f, password: e.target.value })} /></label>` : ''}
      <button class="btn primary full" disabled=${busy}>${busy ? 'Please wait…' : mode === 'in' ? 'Sign in' : mode === 'forgot' ? 'Send reset link' : 'Save password'}</button>
      ${msg ? html`<p class=${/on its way/.test(msg) ? 'muted' : 'neg'}>${msg}</p>` : ''}
      ${mode === 'in' ? html`<button type="button" class="link" onClick=${() => { setMode('forgot'); setMsg(''); }}>Forgot your password?</button>` : mode === 'forgot' ? html`<button type="button" class="link" onClick=${() => { setMode('in'); setMsg(''); }}>Back to sign in</button>` : ''}
      <p class="muted small">Accounts are created by your admin.</p></form></div>`;
  }
  function AccountDialog({ onClose }) {
    const [pw, setPw] = useState(''); const [pw2, setPw2] = useState(''); const u = ctx().user || {};
    return html`<${Dialog} title="My account" onClose=${onClose}><p><b>${u.name}</b><br/><span class="muted">${u.email} · ${deptName(u.department_id)} · ${u.role === 'admin' ? 'Admin' : 'Member'}</span></p>
      ${G.mode === 'supabase' ? html`<div class="form2"><label>New password<input type="password" autocomplete="new-password" value=${pw} onInput=${e => setPw(e.target.value)} /></label><label>Repeat<input type="password" autocomplete="new-password" value=${pw2} onInput=${e => setPw2(e.target.value)} /></label></div>
      <div class="row-end"><button class="btn" onClick=${async () => { await G.store.signOut(); onClose(); }}>Sign out</button><button class="btn primary" disabled=${pw.length < 8 || pw !== pw2} onClick=${async () => { try { await G.store.updatePassword(pw); toast('Password changed'); onClose(); } catch (e) { toast(errMsg(e), 'err'); } }}>Change password</button></div>`
      : html`<p class="muted">In the Claude test you are recognised by your claude.ai account.</p>`}<//>`;
  }

  // ------------------------------------------------------------------ shell
  const ICONS = { dashboard: 'M3 17l5-6 4 4 8-10', fixed: 'M5 4h14v16H5zM8 8h8M8 12h8M8 16h5', receipts: 'M12 4v12m0 0l-5-5m5 5l5-5M5 20h14', suppliers: 'M4 7h16M4 12h16M4 17h10', apfixed: 'M4 6h16v12H4zM4 10h16M8 15h3', payables: 'M6 3h9l4 4v14H6zM14 3v5h5', activity: 'M4 12h4l3-7 4 14 3-7h2', admin: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0' };
  function Toasts() { useG(); return html`<div class="toasts" aria-live="polite">${G.toasts.map(t => html`<div class=${'toast ' + t.kind}>${t.msg}</div>`)}</div>`; }
  function Root() { return html`<${App} /><${ConfirmHost} /><${Toasts} />`; }
  function App() {
    useG(); const page = usePage(); const [acct, setAcct] = useState(false); const [menu, setMenu] = useState(false);
    if (G.phase === 'error') return html`<div class="center"><div class="card narrow"><h1>Can't start</h1><p class="neg">${G.error}</p></div></div>`;
    if (G.phase === 'signin' || (G.mode === 'supabase' && G.recovery)) return html`<${SignIn} />`;
    if (G.phase === 'notsetup') return html`<div class="center"><div class="card narrow"><h1>Not set up yet</h1><p>You're signed in as ${G.session && G.session.user.email}, but your account isn't active in Cash availability. Ask an admin to add or enable you.</p><button class="btn" onClick=${() => G.store.signOut()}>Sign out</button></div></div>`;
    if (G.phase === 'loading') return html`<div class="center"><div class="loading"><span class="spin"></span>${G.slow ? "The data can't be reached yet — still trying…" : 'Loading cash position…'}</div></div>`;
    const s = S(); if (!s.settings) return html`<${Setup} />`;
    const c = ctx(); const visible = L.PAGES.filter(p => L.canView(c, p.id)); const cur = L.canView(c, page) ? page : (visible[0] || {}).id;
    const u = c.user; const C = L.compute(s);
    const Page = { dashboard: PageCash, fixed: PageFixed, receipts: PageReceipts, suppliers: PageSuppliers, apfixed: PageApFixed, payables: PagePayables, activity: PageActivity, admin: PageAdmin }[cur];
    const who = G.viewAs ? (u ? u.name : 'Unknown') : u ? (u.name || u.email) : G.owner ? 'Owner' : 'Guest';
    return html`<div class="app">
      <aside class=${'nav' + (menu ? ' open' : '')}>
        <div class="brand"><span class="mark"></span><div><b>Oceanpick</b><span>Cash availability</span></div><button class="icon menu-btn" aria-label="Menu" onClick=${() => setMenu(!menu)}>☰</button></div>
        <div class="navcash"><span>Closing ${fmtDate(s.settings.period_end)}</span><b class=${C.T.closing < 0 ? 'neg' : ''}>USD ${fmt(C.T.closing)}</b><span>Lowest ${fmt(C.T.low)} · ${fmtDate(C.T.lowDate)}</span></div>
        <nav>${visible.map(p => html`<a href=${'#' + HASH[p.id]} class=${p.id === cur ? 'on' : ''} onClick=${() => setMenu(false)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d=${ICONS[p.id]} /></svg><span>${p.name}</span>${L.level(c, p.id) === 'view' ? html`<small>view</small>` : ''}</a>`)}</nav>
        <button class="me" onClick=${() => setAcct(true)}><b>${who}</b><span>${u ? deptName(u.department_id) + (u.role === 'admin' ? ' · Admin' : '') : G.owner ? 'Artifact owner · Admin' : 'Not on the user list'}</span></button>
        <div class="modeflag">${G.mode === 'artifact' ? 'Test in Claude' : 'Live · Supabase'}</div>
      </aside>
      <main>${G.viewAs ? html`<div class="viewas">Viewing as <b>${who}</b> (${u ? deptName(u.department_id) : ''}) — what they see and can change. <button class="btn sm" onClick=${() => { G.viewAs = null; emit(); go('admin'); }}>Stop</button></div>` : ''}
        ${Page ? html`<${Page} />` : html`<div class="center"><div class="card narrow"><h1>No pages</h1><p>Your account has no pages yet. Ask an admin.</p></div></div>`}</main>
      ${acct ? html`<${AccountDialog} onClose=${() => setAcct(false)} />` : ''}
    </div>`;
  }

  render(html`<${Root} />`, document.getElementById('root'));
  boot();
  window.__CA = { G, S, ctx, emit };   // for tests
})();

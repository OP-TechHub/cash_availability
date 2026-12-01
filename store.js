/* Oceanpick Cash Availability — storage adapters.
   One interface, two back ends:
   - ArtifactStore: the Claude artifact database (test phase). Identity = the claude.ai viewer.
   - SupabaseStore: Supabase Postgres + Auth (email/password) + Realtime (production on Vercel).
   Interface: init() → { mode, me, owner }, list(t), watch(t, cb), upsert(t, row), upsertMany(t, rows), remove(t, id),
              signIn, signOut, resetPassword, updatePassword, admin(action, payload), log(entry). */
(function (root) {
  'use strict';
  const L = root.CALogic;
  const TABLES = ['settings', 'departments', 'lines', 'dept_access', 'app_users', 'suppliers', 'payments', 'receipts', 'fixed', 'fixed_master', 'audit'];
  const now = () => new Date().toISOString();

  // ----------------------------------------------------------------- artifact
  function ArtifactStore() {
    let db = null, user = null, meId = null, owner = false;
    const PACKED = { suppliers: 'ca_packed/suppliers' };   // one document holding every supplier: { rows: { <id>: row } }
    // rows keyed by id, so one supplier's change is a merge of that key only (older documents held an array — still read, converted on the next write)
    const packedRows = d => { const r = d && d.rows; const arr = Array.isArray(r) ? r : Object.values(r || {}); return arr.map(x => ({ ...x })).sort((a, b) => (a.sort || 0) - (b.sort || 0)); };
    async function packedWrite(path, rows, removeId) {
      const s = await db.doc(path).get(); const cur = s.exists ? s.data().rows : null;
      if (cur && !Array.isArray(cur) && !removeId) { await db.doc(path).update({ rows: Object.fromEntries(rows.map(r => [r.id, r])) }); return; }
      const map = {}; (Array.isArray(cur) ? cur : Object.values(cur || {})).forEach(r => { map[r.id] = r; });
      rows.forEach(r => { map[r.id] = r; }); if (removeId) delete map[removeId];
      await db.doc(path).set({ rows: map });
    }
    const coll = t => 'ca_' + t;
    // document ids may only use letters, digits and _ - . ~ : @ +  → encode anything else (e.g. the '|' in payment ids) as +XXXX
    const key = id => { const k = String(id).replace(/[^A-Za-z0-9_.~:@-]/g, c => '+' + c.charCodeAt(0).toString(16).padStart(4, '0')); return k === '.' || k === '..' ? '+002e' + k.slice(1) : k; };
    const rowOf = d => ({ id: d.id, ...d.data() });   // the row's own id (stored in the body) wins over the encoded key
    const chains = new Map();                               // one write at a time per document
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    async function retry(fn) {   // the platform rate-limits bursts: back off and try again
      for (let i = 0; ; i++) {
        try { return await fn(); }
        catch (e) { const c = e && e.code; if (i >= 5 || !(c === 'resource_exhausted' || c === 'unavailable')) throw e; await sleep(400 * Math.pow(2, i) + Math.random() * 250); }
      }
    }
    const serial = (key, fn) => { const p = (chains.get(key) || Promise.resolve()).catch(() => {}).then(() => retry(fn)); chains.set(key, p); return p; };
    const clean = (t, row, keep) => { const o = L.pick(t, row); if (t !== 'audit') { o.updated_by = (keep ? row.updated_by : null) || row.updated_by || actor(); o.updated_at = keep && row.updated_at ? row.updated_at : now(); } return JSON.parse(JSON.stringify(o)); };
    let actorId = null; const actor = () => actorId;
    const api = {
      mode: 'artifact',
      async init() {
        if (!(root.claude && typeof root.claude.use === 'function')) throw new Error('Claude artifact runtime not found');
        db = await root.claude.use('db'); user = await root.claude.use('user');
        if (!db) throw new Error('The shared database is not available in this view (signed out?).');
        meId = user ? await user.id() : null; owner = user ? !!(await user.isOwner()) : false;
        actorId = meId ? 'claude:' + meId : null;
        return { mode: 'artifact', claudeId: meId, owner };
      },
      setActor(id) { actorId = id || (meId ? 'claude:' + meId : null); },
      async list(t) {
        if (PACKED[t]) { const s = await db.doc(PACKED[t]).get(); return s.exists ? packedRows(s.data()) : []; }
        const q = await db.collection(coll(t)).limit(1000).get(); return q.docs.map(rowOf);
      },
      watch(t, cb, onErr) {
        if (PACKED[t]) return db.doc(PACKED[t]).onSnapshot(s => cb(s.exists ? packedRows(s.data()) : [], s.metadata), onErr);
        return db.collection(coll(t)).limit(1000).onSnapshot(q => cb(q.docs.map(rowOf), q.metadata), onErr);
      },
      async upsert(t, row) {
        if (PACKED[t]) return serial(PACKED[t], () => packedWrite(PACKED[t], [clean(t, row)]));
        const path = coll(t) + '/' + key(row.id); return serial(path, () => db.doc(path).set(clean(t, row)));
      },
      async upsertMany(t, rows, onProgress) {
        if (PACKED[t]) return serial(PACKED[t], () => packedWrite(PACKED[t], rows.map(r => clean(t, r))));
        let i = 0; for (const r of rows) { await api.upsert(t, r); i++; onProgress && onProgress(i, rows.length); }
      },
      async remove(t, id) {
        if (PACKED[t]) return serial(PACKED[t], () => packedWrite(PACKED[t], [], id));
        const path = coll(t) + '/' + key(id); return serial(path, () => db.doc(path).delete());
      },
      async removeMany(t, ids) { for (const id of ids) await api.remove(t, id); },
      // restore a backup into the test: rows keep their own updated_by / updated_at; replace = rows not in the file are deleted
      async restoreTable(t, rows, o) {
        const opt = o || {}; const keep = rows.map(r => clean(t, r, true));
        if (PACKED[t]) { const path = PACKED[t];
          if (opt.replace) return serial(path, () => retry(() => db.doc(path).set({ rows: Object.fromEntries(keep.map(r => [r.id, r])) })));
          return serial(path, () => packedWrite(path, keep)); }
        let i = 0; for (const r of keep) { const p = coll(t) + '/' + key(r.id); await serial(p, () => retry(() => db.doc(p).set(r))); i++; opt.onProgress && opt.onProgress(i, keep.length); }
        if (opt.replace) { const want = new Set(keep.map(r => String(r.id))); const have = await api.list(t); const gone = have.filter(r => !want.has(String(r.id))).map(r => r.id);
          for (const id of gone) await api.remove(t, id); return { removed: gone.length }; }
        return { removed: 0 };
      },
      async listAll(t) { return api.list(t); },
      async log(e) { try { const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6); await db.doc('ca_audit/' + id).set({ id, at: now(), user_id: actorId, user_name: e.user_name || null, tbl: e.tbl, op: e.op, row_id: e.row_id || null, detail: e.detail || null }); } catch (err) { /* activity is best-effort in the test */ } },
      // identity helpers for the test phase
      async profiles(ids) { try { return user ? await user.profiles(ids) : {}; } catch (e) { return {}; } },
      async search(q) { try { return user && user.search ? await user.search(q) : []; } catch (e) { return []; } },
      async signIn() { throw new Error('In the Claude test, people are identified by their claude.ai account.'); },
      async signOut() {}, async resetPassword() { throw new Error('Passwords apply once the app runs on Supabase.'); }, async updatePassword() { throw new Error('Passwords apply once the app runs on Supabase.'); },
      async admin(action, p) {
        // the test has no passwords: creating a user makes the app user record, linked to a claude.ai account if one was picked
        if (action === 'create') { const id = L.uid('u'); await api.upsert('app_users', { id, email: p.email, name: p.name, department_id: p.department_id || null, role: p.role || 'member', active: true, pages: {}, actions: {}, claude_id: p.claude_id || null }); return { id }; }
        if (action === 'set_active') { const u = (await api.list('app_users')).find(x => x.id === p.id); if (u) await api.upsert('app_users', { ...u, active: !!p.active }); return {}; }
        if (action === 'delete') { await api.remove('app_users', p.id); return {}; }
        if (action === 'set_password' || action === 'set_email') { if (action === 'set_email') { const u = (await api.list('app_users')).find(x => x.id === p.id); if (u) await api.upsert('app_users', { ...u, email: p.email }); } return { note: 'Passwords are set once the app runs on Supabase.' }; }
        throw new Error('Unknown admin action');
      }
    };
    return api;
  }

  // ----------------------------------------------------------------- supabase
  const DB_SCHEMA = 'cash_availability';   // supabase/schema.sql creates every table here
  function SupabaseStore(cfg) {
    let sb = null, session = null;
    const strip = (t, row) => L.pick(t, row);  // updated_by / updated_at are written by the database
    const api = {
      mode: 'supabase',
      async init() {
        if (!root.supabase || !root.supabase.createClient) throw new Error('Supabase library did not load');
        sb = root.supabase.createClient(cfg.url, cfg.anonKey, { db: { schema: DB_SCHEMA }, auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
        api.client = sb;
        const { data } = await sb.auth.getSession(); session = data.session;
        sb.auth.onAuthStateChange((ev, s) => { session = s; api.onAuth && api.onAuth(ev, s); });
        return { mode: 'supabase', session };
      },
      session: () => session,
      async me() { if (!session) return null; const { data, error } = await sb.from('app_users').select('*').eq('id', session.user.id).maybeSingle(); if (error) throw error; return data; },
      async list(t) {
        let q = sb.from(t).select('*'); if (t === 'audit') q = q.order('at', { ascending: false }).limit(500);
        const out = []; let from = 0; const size = 1000;
        for (;;) { const { data, error } = await (t === 'audit' ? q : q.range(from, from + size - 1)); if (error) throw error; out.push(...data); if (t === 'audit' || data.length < size) break; from += size; }
        return out;
      },
      watch(t, cb, onErr) {
        let timer = null; const refetch = () => { clearTimeout(timer); timer = setTimeout(async () => { try { cb(await api.list(t)); } catch (e) { onErr && onErr(e); } }, 250); };
        refetch();
        const ch = sb.channel('rt-' + t + '-' + Math.random().toString(36).slice(2, 7)).on('postgres_changes', { event: '*', schema: DB_SCHEMA, table: t }, refetch).subscribe();
        return () => { clearTimeout(timer); sb.removeChannel(ch); };
      },
      async upsert(t, row) {
        if (t === 'settings') {   // only admins may INSERT settings; everyone with an action UPDATEs the one row
          const { data, error } = await sb.from(t).update(strip(t, row)).eq('id', row.id).select('id'); if (error) throw error;
          if (data && data.length) return;   // otherwise: first set-up by an admin inserts it below
        }
        const { error } = await sb.from(t).upsert(strip(t, row)); if (error) throw error;
      },
      async upsertMany(t, rows, onProgress) { for (let i = 0; i < rows.length; i += 500) { const { error } = await sb.from(t).upsert(rows.slice(i, i + 500).map(r => strip(t, r))); if (error) throw error; onProgress && onProgress(Math.min(i + 500, rows.length), rows.length); } },
      async remove(t, id) { const { error } = await sb.from(t).delete().eq('id', id); if (error) throw error; },
      async removeMany(t, ids) { for (let i = 0; i < ids.length; i += 200) { const { error } = await sb.from(t).delete().in('id', ids.slice(i, i + 200)); if (error) throw error; } },
      // every row, the whole activity log included (the screens only load its latest 500)
      async listAll(t) {
        if (t !== 'audit') return api.list(t);
        const out = []; const size = 1000; for (let from = 0; ; from += size) { const { data, error } = await sb.from('audit').select('*').order('at', { ascending: false }).range(from, from + size - 1); if (error) throw error; out.push(...data); if (data.length < size) break; }
        return out;
      },
      // into the live app a restore only adds or overwrites (the database stamps who and when); replace is refused here
      async restoreTable(t, rows, o) { if (o && o.replace) throw new Error('Replacing all data is only allowed in the Claude test'); await api.upsertMany(t, rows, o && o.onProgress); return { removed: 0 }; },
      async log() { /* the database writes the activity log itself (triggers) */ },
      async signIn(email, password) { const { data, error } = await sb.auth.signInWithPassword({ email, password }); if (error) throw error; session = data.session; return data; },
      async signOut() { await sb.auth.signOut(); session = null; },
      async resetPassword(email) { const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname }); if (error) throw error; },
      async updatePassword(pw) { const { error } = await sb.auth.updateUser({ password: pw }); if (error) throw error; },
      async admin(action, payload) {
        const r = await fetch('/api/admin-users', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (session && session.access_token) }, body: JSON.stringify({ action, ...payload }) });
        const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || ('Admin request failed (' + r.status + ')')); return j;
      },
      async profiles() { return {}; }, async search() { return []; }
    };
    return api;
  }

  function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src)); document.head.appendChild(s); }); }

  // Pick the back end: inside Claude → artifact; on Vercel → /api/config gives the Supabase project.
  async function createStore() {
    if (root.claude && typeof root.claude.use === 'function') return ArtifactStore();
    let cfg = root.CA_CONFIG || null;
    if (!cfg) { try { const r = await fetch('/api/config', { cache: 'no-store' }); if (r.ok) cfg = await r.json(); } catch (e) { /* not on Vercel */ } }
    if (!cfg || !cfg.url || !cfg.anonKey) throw new Error('No Supabase settings found. On Vercel, set SUPABASE_URL and SUPABASE_ANON_KEY (see README).');
    if (!root.supabase) await loadScript('vendor/supabase-js-2.45.4.umd.js');
    return SupabaseStore(cfg);
  }

  root.CAStore = { createStore, TABLES, loadScript };
})(typeof self !== 'undefined' ? self : this);

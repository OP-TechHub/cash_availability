// POST /api/admin-users — user administration that needs the Supabase service key (kept on the server only).
// Caller must send their session token (Authorization: Bearer …) and be an active admin in app_users.
// Actions: create {email, password, name, department_id, role} · set_password {id, password}
//          set_active {id, active} · set_email {id, email} · delete {id}
const { createClient } = require('@supabase/supabase-js');

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const send = (res, code, body) => res.status(code).json(body);

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return send(res, 500, { error: 'Server not configured: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel.' });
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return send(res, 401, { error: 'Not signed in' });

  const sb = createClient(url, key, { db: { schema: 'cash_availability' }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: who, error: werr } = await sb.auth.getUser(token);
  if (werr || !who || !who.user) return send(res, 401, { error: 'Session expired — sign in again' });
  const { data: me } = await sb.from('app_users').select('id, name, email, role, active').eq('id', who.user.id).maybeSingle();
  if (!me || !me.active || me.role !== 'admin') return send(res, 403, { error: 'Only admins can manage users' });

  let b = req.body || {};
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { return send(res, 400, { error: 'Bad request' }); } }
  const log = (op, rowId, detail) => sb.from('audit').insert({ user_id: me.id, user_name: me.name || me.email, tbl: 'app_users', op, row_id: rowId, detail: detail || null });

  try {
    switch (b.action) {
      case 'create': {
        const email = String(b.email || '').trim().toLowerCase(), name = String(b.name || '').trim();
        if (!EMAIL.test(email)) return send(res, 400, { error: 'Enter a valid email' });
        if (!name) return send(res, 400, { error: 'Enter a name' });
        if (String(b.password || '').length < 8) return send(res, 400, { error: 'Password must be at least 8 characters' });
        const role = b.role === 'admin' ? 'admin' : 'member';
        const { data: cu, error } = await sb.auth.admin.createUser({ email, password: b.password, email_confirm: true, user_metadata: { name } });
        if (error) return send(res, 400, { error: error.message });
        const { error: ierr } = await sb.from('app_users').insert({ id: cu.user.id, email, name, department_id: b.department_id || null, role, active: true, pages: {}, actions: {} });
        if (ierr) { await sb.auth.admin.deleteUser(cu.user.id); return send(res, 400, { error: ierr.message }); }
        await log('create', cu.user.id, { new: { email, name, department_id: b.department_id || null, role } });
        return send(res, 200, { id: cu.user.id });
      }
      case 'set_password': {
        if (String(b.password || '').length < 8) return send(res, 400, { error: 'Password must be at least 8 characters' });
        const { error } = await sb.auth.admin.updateUserById(b.id, { password: b.password });
        if (error) return send(res, 400, { error: error.message });
        await log('password', b.id); return send(res, 200, { ok: true });
      }
      case 'set_active': {
        if (b.id === me.id && !b.active) return send(res, 400, { error: 'You cannot disable yourself' });
        const { error: uerr } = await sb.from('app_users').update({ active: !!b.active }).eq('id', b.id);
        if (uerr) return send(res, 400, { error: uerr.message });
        const { error } = await sb.auth.admin.updateUserById(b.id, { ban_duration: b.active ? 'none' : '876000h' });
        if (error) return send(res, 400, { error: error.message });
        await log(b.active ? 'enable' : 'disable', b.id); return send(res, 200, { ok: true });
      }
      case 'set_email': {
        const email = String(b.email || '').trim().toLowerCase();
        if (!EMAIL.test(email)) return send(res, 400, { error: 'Enter a valid email' });
        const { error } = await sb.auth.admin.updateUserById(b.id, { email, email_confirm: true });
        if (error) return send(res, 400, { error: error.message });
        await sb.from('app_users').update({ email }).eq('id', b.id);
        await log('email', b.id, { new: { email } }); return send(res, 200, { ok: true });
      }
      case 'delete': {
        if (b.id === me.id) return send(res, 400, { error: 'You cannot delete yourself' });
        const { data: target } = await sb.from('app_users').select('role, active').eq('id', b.id).maybeSingle();
        if (target && target.role === 'admin') {
          const { count } = await sb.from('app_users').select('id', { count: 'exact', head: true }).eq('role', 'admin').eq('active', true).neq('id', b.id);
          if (!count) return send(res, 400, { error: 'At least one active admin must remain' });
        }
        const { error } = await sb.auth.admin.deleteUser(b.id);   // app_users row goes with it (on delete cascade)
        if (error) return send(res, 400, { error: error.message });
        await log('delete', b.id); return send(res, 200, { ok: true });
      }
      default: return send(res, 400, { error: 'Unknown action' });
    }
  } catch (e) { return send(res, 500, { error: (e && e.message) || 'Server error' }); }
};

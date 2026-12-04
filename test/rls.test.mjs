// Row-level security test in PGlite (real Postgres in WebAssembly). Run from this folder: npm i @electric-sql/pglite@0.2.17 && node rls.test.mjs
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
const db = new PGlite();
const ok = (c, m) => console.log((c ? 'PASS ' : 'FAIL ') + m);
// --- Supabase stand-ins: roles, auth schema, auth.uid(), realtime publication
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
  create publication supabase_realtime;`);
await db.exec(fs.readFileSync('../supabase/schema.sql', 'utf8'));
await db.exec(fs.readFileSync('../supabase/schema.sql', 'utf8'));   // re-run must be safe
await db.exec('set search_path to cash_availability, public');   // tests use unqualified table names
await db.exec(fs.readFileSync('../supabase/seed.sql', 'utf8'));
await db.exec(fs.readFileSync('../supabase/seed.sql', 'utf8'));
const U = { admin: '00000000-0000-0000-0000-000000000001', fin: '00000000-0000-0000-0000-000000000002', sc: '00000000-0000-0000-0000-000000000003', com: '00000000-0000-0000-0000-000000000004', nodept: '00000000-0000-0000-0000-000000000005', off: '00000000-0000-0000-0000-000000000006', comper: '00000000-0000-0000-0000-000000000007' };
for (const [k, id] of Object.entries(U)) await db.query('insert into auth.users values ($1, $2)', [id, k + '@oceanpick.lk']);
await db.exec(`insert into cash_availability.app_users (id, email, name, department_id, role, active, actions) values
  ('${U.admin}', 'admin@oceanpick.lk', 'Tech Hub', 'finance', 'admin', true, '{}'),
  ('${U.fin}', 'fin@oceanpick.lk', 'Fin', 'finance', 'member', true, '{}'),
  ('${U.sc}', 'sc@oceanpick.lk', 'Sam', 'supply_chain', 'member', true, '{}'),
  ('${U.com}', 'com@oceanpick.lk', 'Cara', 'commercial', 'member', true, '{}'),
  ('${U.nodept}', 'nodept@oceanpick.lk', 'Nobody', null, 'member', true, '{}'),
  ('${U.off}', 'off@oceanpick.lk', 'Off', 'finance', 'member', false, '{}'),
  ('${U.comper}', 'comper@oceanpick.lk', 'Cara+period', 'commercial', 'member', true, '{"period": true}')`);
const counts = await db.query(`select (select count(*) from suppliers) s, (select count(*) from receipts) r, (select count(*) from fixed) f, (select count(*) from payments) p, (select sum(total_usd) from suppliers) t`);
ok(counts.rows[0].s == 179 && counts.rows[0].p == 3, 'seed loaded: ' + JSON.stringify(counts.rows[0]));
async function as(who, sql, params) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${who ? U[who] : ''}', false); set role authenticated;`);
  try { const r = await db.query(sql, params || []); await db.exec('reset role'); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { await db.exec('reset role'); return { ok: false, err: e.message }; }
}
const pay = (sid, d, a) => `insert into payments (id, supplier_id, pay_date, amount_usd) values ('${sid}|${d}', '${sid}', '${d}', ${a}) on conflict (id) do update set amount_usd = excluded.amount_usd`;
let r;
r = await as('sc', pay('VNLO-000374', '2026-12-17', 1000)); ok(!r.ok, 'Supply chain cannot plan before Finance confirms (' + (r.err || 'inserted!') + ')');
r = await as('fin', `update settings set fixed_confirmed = true where id = 'main'`); ok(r.ok && r.n === 1, 'Finance confirms fixed payments');
r = await as('fin', `select fixed_confirmed_by::text by from settings`); ok(r.rows[0].by === U.fin, 'confirmation stamped with Finance user');
r = await as('sc', pay('VNLO-000374', '2026-12-17', 1000)); ok(r.ok, 'Supply chain plans its own line after confirm');
r = await as('sc', pay('VNLO-000374', '2026-12-17', 1500)); ok(r.ok, 'Supply chain upserts the same payment (on conflict update)');
r = await as('sc', pay('VNLO-000011', '2026-12-17', 1000)); ok(!r.ok, 'Supply chain cannot plan a Commercial line (' + (r.err || '').slice(0, 50) + ')');
r = await as('sc', `delete from payments where id = 'VNLO-000011|2026-12-03'`); ok(r.ok && r.n === 0, 'Supply chain cannot delete a Commercial payment (0 rows)');
r = await as('com', pay('VNLO-000011', '2026-12-17', 2500)); ok(r.ok, 'Commercial plans its own line');
r = await as('fin', pay('VNLO-000145', '2026-12-17', 700)); ok(r.ok, 'Finance plans any line (all_lines)');
r = await as('sc', `update settings set opening_balance = 999 where id = 'main'`); ok(r.ok && r.n === 0, 'Supply chain cannot change settings (0 rows)');
r = await as('comper', `update settings set opening_balance = 1234 where id = 'main'`); ok(r.ok && r.n === 1, 'User with period action (override) changes opening balance');
r = await as('sc', `update settings set opening_note = 'x' where id = 'main'`); ok(r.ok && r.n === 0, 'Supply chain cannot change the opening balance note');
r = await as('comper', `update settings set opening_balance = 47005.69, opening_as_at = '2026-12-03', opening_note = 'Cash book available · Bank_status.xlsx' where id = 'main'`); ok(r.ok && r.n === 1, 'User with period action sets the opening balance from a bank status file');
r = await as('comper', `update settings set fixed_confirmed = false where id = 'main'`); ok(!r.ok, 'Period action alone cannot reopen fixed payments (' + (r.err || '') + ')');
r = await as('comper', `update settings set fixed_confirmed_by = '${U.comper}' where id = 'main'`); r = await as('admin', `select fixed_confirmed_by::text by from settings`); ok(r.rows[0].by === U.fin, 'confirmed-by cannot be forged');
r = await as('com', `insert into receipts (id, rdate, amount) values ('rX', '2026-12-20', 10000)`); ok(r.ok, 'Commercial adds a receipt');
r = await as('sc', `insert into receipts (id, rdate, amount) values ('rY', '2026-12-20', 10000)`); ok(!r.ok, 'Supply chain cannot add a receipt');
r = await as('fin', `update fixed set amount = 5 where id = 'fx-epf-2026-12'`); ok(r.ok && r.n === 0, 'Finance cannot edit fixed after confirming (0 rows)');
r = await as('admin', `update fixed set amount = 45000, fdate = '2026-12-26' where id = 'fx-salary-amount-2026-12'`); ok(r.ok && r.n === 1, 'Admin can still edit fixed');
r = await as('nodept', `select count(*) c from suppliers`); ok(r.rows[0].c == 179, 'No-department user sees the cash page data (suppliers readable)');
r = await as('nodept', `select count(*) c from audit`); ok(r.rows[0].c == 0, 'No-department user cannot read Activity');
r = await as('nodept', `select count(*) c from fixed_master`); ok(r.rows[0].c == 0, 'No-department user cannot read the recurring fixed list');
r = await as('off', `select count(*) c from settings`); ok(r.rows[0].c == 0, 'Disabled user reads nothing');
r = await as(null, `select count(*) c from suppliers`); ok(r.rows[0].c == 0, 'Signed-out (no uid) reads nothing');
r = await as('sc', `update app_users set role = 'admin' where id = '${U.sc}'`); ok(r.ok && r.n === 0, 'Member cannot make themselves admin');
r = await as('admin', `update app_users set role = 'member' where id = '${U.admin}'`); ok(!r.ok, 'Last admin cannot be demoted (' + (r.err || '') + ')');
r = await as('admin', `update app_users set pages = '{"receipts":"edit"}' where id = '${U.sc}'`); ok(r.ok && r.n === 1, 'Admin gives Sam a per-user override');
r = await as('sc', `insert into receipts (id, rdate, amount) values ('rZ', '2026-12-21', 5000)`); ok(r.ok, 'Override lets Sam add a receipt');
r = await as('sc', `insert into suppliers (id, name, line_id, manual, total_usd) values ('MAN-1', 'Dry ice advance', 'oxygen-other-direct-costs', true, 800)`); ok(r.ok, 'Supply chain adds a payee on its own line');
r = await as('sc', `insert into suppliers (id, name, line_id, manual, total_usd) values ('MAN-2', 'X', 'processing-packing-freight-ice', true, 800)`); ok(!r.ok, 'Supply chain cannot add a payee on a Commercial line (no division given)');
r = await as('sc', `insert into suppliers (id, name, line_id, department_id, manual, total_usd) values ('MAN-3', 'Y', 'processing-packing-freight-ice', 'supply_chain', true, 800)`); ok(r.ok, 'Supply chain adds its own payee on any line when it is the responsible division');
r = await as('sc', `insert into suppliers (id, name, line_id, department_id, manual, total_usd) values ('MAN-4', 'Z', 'oxygen-other-direct-costs', 'commercial', true, 800)`); ok(!r.ok, 'Supply chain cannot add a payee for another division');
r = await as('sc', pay('VNLO-000145', '2026-12-17', 300)); ok(r.ok, 'Brown & Company (G&A, Division Supply Chain in the book) is planned by Supply chain');
r = await as('sc', pay('VNLO-000006', '2026-12-17', 300)); ok(!r.ok, 'Ceylon Fresh Seafood (Division Commercial) is not planned by Supply chain');
r = await as('sc', pay('VNACC-000002', '2026-12-17', 300)); ok(r.ok, 'Monaro (moved from Finance to Supply chain on 1 Dec) is planned by Supply chain');
r = await as('sc', pay('VNACC-000027', '2026-12-17', 300)); ok(!r.ok, 'HO Rent (Supply chain, paid through Fixed payments) cannot be planned on Supplier payments');
r = await as('admin', `update fixed_master set supplier_id = null where id = 'fx-h-o-rent-mhm-safeer'`); ok(r.ok && r.n === 1, 'Admin unlinks the HO rent fixed payment');
r = await as('sc', pay('VNACC-000027', '2026-12-17', 300)); ok(r.ok, 'Unlinked, HO Rent is planned by Supply chain again');
r = await as('sc', `update fixed_master set supplier_id = 'VNACC-000027' where id = 'fx-h-o-rent-mhm-safeer'`); ok(r.ok && r.n === 0, 'Supply chain cannot link fixed payments (0 rows)');
r = await as('com', pay('VNLO-000546', '2026-12-17', 300)); ok(r.ok, 'Pearl Isle (G&A, Division Commercial) is planned by Commercial');
r = await as('sc', `update suppliers set department_id = 'commercial' where id = 'VNLO-000145'`); ok(r.ok && r.n === 0, 'A member cannot change the responsible division');
r = await as('admin', `update suppliers set department_id = 'finance' where id = 'VNLO-000145'`); ok(r.ok && r.n === 1, 'Admin changes the responsible division');
r = await as('sc', pay('VNLO-000145', '2026-12-31', 300)); ok(!r.ok, 'After the admin moved it to Finance, Supply chain can no longer plan it');
r = await as('admin', `select count(*) c from audit where tbl = 'suppliers' and row_id = 'VNLO-000145'`); ok(r.rows[0].c == 1, 'The division change is in the activity log');
r = await as('admin', `select count(*) c from suppliers where department_id = 'qc'`); ok(r.rows[0].c == 2, 'QC is responsible for 2 suppliers (seed)');
r = await as('sc', `update suppliers set total_usd = 1 where id = 'VNLO-000374'`); ok(r.ok && r.n === 0, 'Supply chain cannot change outstanding balances');
r = await as('admin', `select tbl, op, user_name, detail->'new'->>'name' nm from audit order by id`); ok(r.rows.some(a => a.tbl === 'payments' && a.user_name === 'Sam' && a.nm === 'Industrial Gases (Pvt) Ltd'), 'Activity records who changed a payment, with the supplier name (' + r.rows.length + ' rows)');
r = await as('admin', `select app_level('suppliers') a, app_can('all_lines') b`); ok(r.rows[0].a === 'edit' && r.rows[0].b === true, 'admin helpers');
r = await as('sc', `select app_level('suppliers') a, app_level('payables') b, app_level('admin') c, app_can('all_lines') d, app_can_plan('VNLO-000374') e, app_can_plan('VNLO-000011') f`); ok(JSON.stringify(r.rows[0]) === '{"a":"edit","b":"hidden","c":"hidden","d":false,"e":true,"f":false}', 'Sam helpers ' + JSON.stringify(r.rows[0]));
r = await db.query(`select tablename from pg_publication_tables where pubname = 'supabase_realtime' order by 1`); ok(r.rows.length === 11, 'realtime on ' + r.rows.length + ' tables');
r = await as('fin', `update settings set opening_balance = 5000 where id = 'main' returning id`); ok(r.ok && r.rows.length === 1, 'Finance updates settings with UPDATE ... RETURNING (what the app sends)'); r = await as('fin', `insert into settings (id, period_start, period_end) values ('main', '2026-12-01', '2027-01-31')`); ok(!r.ok, 'Only admins may insert settings');
r = await as('fin', `update settings set fixed_horizon_days = 31 where id = 'main'`); ok(r.ok, 'Finance changes the fixed-payment window (days)'); r = await as('com', `update settings set fixed_horizon_days = 60 where id = 'main'`); ok(!r.ok || r.n === 0, 'Commercial cannot change the fixed-payment window'); r = await db.query(`select fixed_horizon_days from cash_availability.settings`); ok(r.rows[0].fixed_horizon_days === 31, 'Window still 31 days');
r = await as('fin', `insert into payments (id, supplier_id, pay_date, amount_usd) values ('bad-id', 'VNLO-000374', '2026-12-17', 5)`); ok(!r.ok, 'payment id must be supplier|date');

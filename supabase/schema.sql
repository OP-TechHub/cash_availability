-- =====================================================================================
-- Oceanpick Cash Availability — Supabase schema (Postgres 15+)
-- Run once in the Supabase SQL editor (Project → SQL Editor → New query → paste → Run),
-- then run seed.sql. Safe to re-run: tables use IF NOT EXISTS, functions/policies are replaced.
--
-- Everything lives in its own schema, cash_availability (the Supabase project is shared with
-- other apps). After the first run add it to Project Settings → API → Exposed schemas.
--
-- Access model (mirrors logic.js level() / can() / planBlock()):
--   * app_users.role = 'admin'  → every page at Edit, every action, Users & access.
--   * otherwise page level = app_users.pages[page]  ?? dept_access[department].pages[page] ?? 'hidden'
--     and action        = app_users.actions[action] ?? dept_access[department].actions[action] ?? false
--     (a user without a department uses the dept_access row '_guest').
--   * Suppliers linked to an active recurring fixed payment (fixed_master.supplier_id) are paid through
--     Fixed payments and cannot be planned on Supplier payments (except by admins / a payables upload).
--   * Supplier payments can be changed when the user has Edit on 'suppliers', Finance has
--     confirmed the fixed payments (if settings.require_fixed_first), and the supplier's
--     responsible division is the user's department (or the user may plan 'all_lines').
--     Responsible division = suppliers.department_id (the workbook's Division column; admins
--     change it), else the 13-week line's default division.
-- Every rule is enforced here with row-level security, so hiding a page in the app is
-- never the only protection.
-- =====================================================================================


-- ------------------------------------------------------------------ schema
create schema if not exists cash_availability;

-- ------------------------------------------------------------------ tables
create table if not exists cash_availability.departments (
  id text primary key, name text not null, sort int not null default 0,
  updated_by uuid, updated_at timestamptz not null default now());

create table if not exists cash_availability.lines (
  id text primary key, name text not null,
  department_id text references cash_availability.departments(id) on update cascade on delete set null,
  sort int not null default 0, updated_by uuid, updated_at timestamptz not null default now());

create table if not exists cash_availability.dept_access (
  id text primary key,                                   -- a department id, or '_guest'
  pages jsonb not null default '{}'::jsonb, actions jsonb not null default '{}'::jsonb,
  updated_by uuid, updated_at timestamptz not null default now());

create table if not exists cash_availability.app_users (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique, name text,
  department_id text references cash_availability.departments(id) on update cascade on delete set null,
  role text not null default 'member' check (role in ('admin', 'member')),
  active boolean not null default true,
  pages jsonb not null default '{}'::jsonb, actions jsonb not null default '{}'::jsonb,
  claude_id text, created_at timestamptz not null default now(),
  updated_by uuid, updated_at timestamptz not null default now());

create table if not exists cash_availability.settings (
  id text primary key default 'main' check (id = 'main'),
  company text,
  period_start date not null, period_end date not null check (period_end >= period_start),
  opening_balance numeric(16,2) not null default 0, opening_as_at date,
  opening_note text,                                            -- where the opening balance came from (bank status file, or entered by hand)
  fx_lkr numeric(12,4) not null default 330 check (fx_lkr > 0),
  pay_lag_days int not null default 2 check (pay_lag_days between 0 and 60),
  fixed_confirmed boolean not null default false, fixed_confirmed_by uuid, fixed_confirmed_at timestamptz,
  require_fixed_first boolean not null default true,
  payables_as_at date, payables_note text,
  extra_pay_dates date[] not null default '{}',
  fixed_horizon_days int not null default 30 check (fixed_horizon_days between 0 and 400),   -- count fixed payments due in the next N days (0 = whole period)
  updated_by uuid, updated_at timestamptz not null default now());
alter table cash_availability.settings add column if not exists fixed_horizon_days int not null default 30;
alter table cash_availability.settings add column if not exists opening_note text;

create table if not exists cash_availability.suppliers (
  id text primary key,                                   -- BC vendor no. (or MAN-… for an added payee)
  name text not null,
  line_id text references cash_availability.lines(id) on update cascade on delete set null,
  category text,
  department_id text references cash_availability.departments(id) on update cascade on delete set null,  -- responsible division (else the line's default)
  critical_rank int, currencies text,
  usd_incl numeric(16,2) not null default 0, usd_only numeric(16,2) not null default 0,
  eur_usd numeric(16,2) not null default 0, gbp_usd numeric(16,2) not null default 0,
  lkr numeric(18,2) not null default 0, total_usd numeric(16,2) not null default 0,
  avg_monthly_usd numeric(16,2) not null default 0,
  age1 numeric(16,2) not null default 0, age2 numeric(16,2) not null default 0, age3 numeric(16,2) not null default 0,
  age4 numeric(16,2) not null default 0, age5 numeric(16,2) not null default 0,
  sort int not null default 0, manual boolean not null default false, active boolean not null default true,
  updated_by uuid, updated_at timestamptz not null default now());

create table if not exists cash_availability.payments (
  id text primary key,                                   -- '<supplier_id>|<yyyy-mm-dd>'
  supplier_id text not null references cash_availability.suppliers(id) on update cascade on delete cascade,
  pay_date date not null, amount_usd numeric(16,2) not null check (amount_usd > 0), note text,
  updated_by uuid, updated_at timestamptz not null default now(),
  unique (supplier_id, pay_date),
  check (id = supplier_id || '|' || to_char(pay_date, 'YYYY-MM-DD')));

create table if not exists cash_availability.receipts (
  id text primary key, rdate date, source text, description text,
  currency text not null default 'USD' check (currency in ('USD', 'LKR')),
  amount numeric(18,2), confidence text not null default 'Likely' check (confidence in ('Confirmed', 'Likely', 'Possible')),
  included boolean not null default true,
  updated_by uuid, updated_at timestamptz not null default now());

create table if not exists cash_availability.fixed (
  id text primary key, fdate date, category text, description text,
  currency text not null default 'USD' check (currency in ('USD', 'LKR')),
  amount numeric(18,2), note text, master_id text,
  updated_by uuid, updated_at timestamptz not null default now());

create table if not exists cash_availability.fixed_master (
  id text primary key, category text, description text,
  currency text not null default 'USD' check (currency in ('USD', 'LKR')),
  amount numeric(18,2), due_day text, frequency text not null default 'monthly',
  active boolean not null default true, sort int not null default 0, note text,
  supplier_id text references cash_availability.suppliers(id) on update cascade on delete set null,   -- pays this supplier in the payables list
  updated_by uuid, updated_at timestamptz not null default now());
-- later additions (safe on an existing database): note; quarterly frequency (due in Jan, Apr, Jul, Oct)
alter table cash_availability.fixed_master add column if not exists note text;
alter table cash_availability.fixed_master add column if not exists supplier_id text references cash_availability.suppliers(id) on update cascade on delete set null;
create index if not exists fixed_master_supplier_idx on cash_availability.fixed_master (supplier_id);
alter table cash_availability.fixed_master drop constraint if exists fixed_master_frequency_check;
alter table cash_availability.fixed_master add constraint fixed_master_frequency_check check (frequency in ('monthly', 'quarterly', 'once'));

create table if not exists cash_availability.audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(), user_id uuid, user_name text,
  tbl text not null, op text not null, row_id text, detail jsonb);
create index if not exists audit_at_idx on cash_availability.audit (at desc);
create index if not exists payments_supplier_idx on cash_availability.payments (supplier_id);
create index if not exists suppliers_line_idx on cash_availability.suppliers (line_id);

-- ------------------------------------------------------------------ permission helpers
create or replace function cash_availability.app_is_user() returns boolean
language sql stable security definer set search_path = cash_availability as $$
  select exists (select 1 from cash_availability.app_users where id = auth.uid() and active) $$;

create or replace function cash_availability.app_is_admin() returns boolean
language sql stable security definer set search_path = cash_availability as $$
  select exists (select 1 from cash_availability.app_users where id = auth.uid() and active and role = 'admin') $$;

create or replace function cash_availability.app_dept() returns text
language sql stable security definer set search_path = cash_availability as $$
  select coalesce((select department_id from cash_availability.app_users where id = auth.uid() and active), '_guest') $$;

create or replace function cash_availability.app_level(p text) returns text
language plpgsql stable security definer set search_path = cash_availability as $$
declare u cash_availability.app_users; lvl text;
begin
  select * into u from cash_availability.app_users where id = auth.uid() and active;
  if not found then return 'hidden'; end if;
  if u.role = 'admin' then return 'edit'; end if;
  if p = 'admin' then return 'hidden'; end if;
  lvl := u.pages ->> p;
  if lvl is null or lvl not in ('hidden', 'view', 'edit') then
    select a.pages ->> p into lvl from cash_availability.dept_access a where a.id = coalesce(u.department_id, '_guest');
  end if;
  if lvl is null or lvl not in ('hidden', 'view', 'edit') then return 'hidden'; end if;
  return lvl;
end $$;

create or replace function cash_availability.app_can(a text) returns boolean
language plpgsql stable security definer set search_path = cash_availability as $$
declare u cash_availability.app_users; v jsonb;
begin
  select * into u from cash_availability.app_users where id = auth.uid() and active;
  if not found then return false; end if;
  if u.role = 'admin' then return true; end if;
  v := u.actions -> a;
  if v is not null and jsonb_typeof(v) = 'boolean' then return v = 'true'::jsonb; end if;
  return coalesce((select (d.actions -> a) = 'true'::jsonb from cash_availability.dept_access d where d.id = coalesce(u.department_id, '_guest')), false);
end $$;

create or replace function cash_availability.app_fixed_lock() returns boolean
language sql stable security definer set search_path = cash_availability as $$
  select coalesce((select require_fixed_first and not fixed_confirmed from cash_availability.settings where id = 'main'), false) $$;

create or replace function cash_availability.app_fixed_confirmed() returns boolean
language sql stable security definer set search_path = cash_availability as $$
  select coalesce((select fixed_confirmed from cash_availability.settings where id = 'main'), false) $$;

create or replace function cash_availability.app_line_dept(lid text) returns text
language sql stable security definer set search_path = cash_availability as $$
  select department_id from cash_availability.lines where id = lid $$;

create or replace function cash_availability.app_supplier_dept(sid text) returns text
language sql stable security definer set search_path = cash_availability as $$
  select coalesce(s.department_id, l.department_id) from cash_availability.suppliers s left join cash_availability.lines l on l.id = s.line_id where s.id = sid $$;

create or replace function cash_availability.app_can_plan(sid text) returns boolean
language plpgsql stable security definer set search_path = cash_availability as $$
begin
  if cash_availability.app_is_admin() then return true; end if;
  -- a supplier paid through Fixed payments is not planned on Supplier payments (no double allocation)
  if exists (select 1 from cash_availability.fixed_master m where m.supplier_id = sid and m.active) then return false; end if;
  if cash_availability.app_level('suppliers') <> 'edit' then return false; end if;
  if cash_availability.app_fixed_lock() then return false; end if;
  if cash_availability.app_can('all_lines') then return true; end if;
  return coalesce(cash_availability.app_supplier_dept(sid) = cash_availability.app_dept(), false);
end $$;

-- ------------------------------------------------------------------ triggers
create or replace function cash_availability.tg_set_updated() returns trigger
language plpgsql as $$
begin
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  new.updated_at := now();
  return new;
end $$;

create or replace function cash_availability.tg_audit() returns trigger
language plpgsql security definer set search_path = cash_availability as $$
declare o jsonb; n jsonb; rid text; who text;
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old) - 'updated_at' - 'updated_by'; end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new) - 'updated_at' - 'updated_by'; end if;
  if tg_op = 'UPDATE' and o = n then return null; end if;           -- nothing really changed
  rid := coalesce(n ->> 'id', o ->> 'id');
  select coalesce(name, email) into who from cash_availability.app_users where id = auth.uid();
  if tg_table_name = 'payments' then
    n := case when n is null then null else n || jsonb_build_object('name', (select name from cash_availability.suppliers where id = n ->> 'supplier_id')) end;
    o := case when o is null then null else o || jsonb_build_object('name', (select name from cash_availability.suppliers where id = o ->> 'supplier_id')) end;
  end if;
  insert into cash_availability.audit (user_id, user_name, tbl, op, row_id, detail)
  values (auth.uid(), who, tg_table_name, lower(tg_op), rid, jsonb_strip_nulls(jsonb_build_object('old', o, 'new', n)));
  return null;
end $$;

-- settings: each group of fields needs its own action; confirming stamps who and when
create or replace function cash_availability.tg_guard_settings() returns trigger
language plpgsql security definer set search_path = cash_availability as $$
begin
  if new.fixed_confirmed is distinct from old.fixed_confirmed then
    new.fixed_confirmed_by := case when new.fixed_confirmed then auth.uid() else null end;
    new.fixed_confirmed_at := case when new.fixed_confirmed then now() else null end;
  else
    new.fixed_confirmed_by := old.fixed_confirmed_by; new.fixed_confirmed_at := old.fixed_confirmed_at;
  end if;
  if auth.uid() is null or cash_availability.app_is_admin() then return new; end if;   -- SQL editor / service role / admin
  if (new.period_start, new.period_end, new.opening_balance, new.opening_as_at, new.opening_note, new.fx_lkr, new.pay_lag_days, new.require_fixed_first, new.extra_pay_dates, new.company, new.fixed_horizon_days)
     is distinct from (old.period_start, old.period_end, old.opening_balance, old.opening_as_at, old.opening_note, old.fx_lkr, old.pay_lag_days, old.require_fixed_first, old.extra_pay_dates, old.company, old.fixed_horizon_days)
     and not cash_availability.app_can('period') then
    raise exception 'You may not change the period, opening balance or FX rate' using errcode = '42501';
  end if;
  if new.fixed_confirmed is distinct from old.fixed_confirmed and not cash_availability.app_can('fixed_confirm') then
    raise exception 'You may not confirm or reopen the fixed payments' using errcode = '42501';
  end if;
  if (new.payables_as_at, new.payables_note) is distinct from (old.payables_as_at, old.payables_note) and not cash_availability.app_can('import_payables') then
    raise exception 'You may not upload payables' using errcode = '42501';
  end if;
  return new;
end $$;

-- at least one active admin must remain
create or replace function cash_availability.tg_keep_admin() returns trigger
language plpgsql security definer set search_path = cash_availability as $$
begin
  if old.role = 'admin' and old.active and (tg_op = 'DELETE' or new.role <> 'admin' or not new.active) then
    if not exists (select 1 from cash_availability.app_users where id <> old.id and role = 'admin' and active) then
      raise exception 'At least one active admin must remain' using errcode = '42501';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

do $$
declare t text;
begin
  foreach t in array array['departments','lines','dept_access','app_users','settings','suppliers','payments','receipts','fixed','fixed_master'] loop
    execute format('drop trigger if exists set_updated on cash_availability.%I', t);
    execute format('create trigger set_updated before insert or update on cash_availability.%I for each row execute function cash_availability.tg_set_updated()', t);
  end loop;
  foreach t in array array['departments','lines','dept_access','app_users','settings','payments','receipts','fixed','fixed_master'] loop
    execute format('drop trigger if exists audit_row on cash_availability.%I', t);
    execute format('create trigger audit_row after insert or update or delete on cash_availability.%I for each row execute function cash_availability.tg_audit()', t);
  end loop;
end $$;
drop trigger if exists audit_payee on cash_availability.suppliers;
create trigger audit_payee after insert on cash_availability.suppliers for each row when (new.manual) execute function cash_availability.tg_audit();
drop trigger if exists audit_supplier_dept on cash_availability.suppliers;
create trigger audit_supplier_dept after update on cash_availability.suppliers for each row when (old.department_id is distinct from new.department_id) execute function cash_availability.tg_audit();
drop trigger if exists guard_settings on cash_availability.settings;
create trigger guard_settings before update on cash_availability.settings for each row execute function cash_availability.tg_guard_settings();
drop trigger if exists keep_admin on cash_availability.app_users;
create trigger keep_admin before update or delete on cash_availability.app_users for each row execute function cash_availability.tg_keep_admin();

-- ------------------------------------------------------------------ row-level security
alter table cash_availability.departments enable row level security;
alter table cash_availability.lines enable row level security;
alter table cash_availability.dept_access enable row level security;
alter table cash_availability.app_users enable row level security;
alter table cash_availability.settings enable row level security;
alter table cash_availability.suppliers enable row level security;
alter table cash_availability.payments enable row level security;
alter table cash_availability.receipts enable row level security;
alter table cash_availability.fixed enable row level security;
alter table cash_availability.fixed_master enable row level security;
alter table cash_availability.audit enable row level security;

do $$
declare r record;
begin   -- drop this app's policies so the file can be re-run
  for r in select policyname, tablename from pg_policies where schemaname = 'cash_availability' and policyname like 'ca_%' loop
    execute format('drop policy %I on cash_availability.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- reference tables: every active user reads; admins change
create policy ca_read on cash_availability.departments for select to authenticated using (cash_availability.app_is_user());
create policy ca_write on cash_availability.departments for all to authenticated using (cash_availability.app_is_admin()) with check (cash_availability.app_is_admin());
create policy ca_read on cash_availability.lines for select to authenticated using (cash_availability.app_is_user());
create policy ca_write on cash_availability.lines for all to authenticated using (cash_availability.app_is_admin()) with check (cash_availability.app_is_admin());
create policy ca_read on cash_availability.dept_access for select to authenticated using (cash_availability.app_is_user());
create policy ca_write on cash_availability.dept_access for all to authenticated using (cash_availability.app_is_admin()) with check (cash_availability.app_is_admin());
create policy ca_read on cash_availability.app_users for select to authenticated using (cash_availability.app_is_user());
create policy ca_write on cash_availability.app_users for all to authenticated using (cash_availability.app_is_admin()) with check (cash_availability.app_is_admin());

-- settings: read by every active user; field-level checks in tg_guard_settings.
-- (Postgres checks the INSERT rule on an upsert too, so the app UPDATEs the existing 'main' row.)
create policy ca_read on cash_availability.settings for select to authenticated using (cash_availability.app_is_user());
create policy ca_insert on cash_availability.settings for insert to authenticated with check (cash_availability.app_is_admin());
create policy ca_update on cash_availability.settings for update to authenticated
  using (cash_availability.app_is_admin() or cash_availability.app_can('period') or cash_availability.app_can('fixed_confirm') or cash_availability.app_can('import_payables'))
  with check (cash_availability.app_is_admin() or cash_availability.app_can('period') or cash_availability.app_can('fixed_confirm') or cash_availability.app_can('import_payables'));

-- suppliers (payables): read by anyone who sees the cash, supplier or payables pages
create policy ca_read on cash_availability.suppliers for select to authenticated
  using (cash_availability.app_level('suppliers') <> 'hidden' or cash_availability.app_level('payables') <> 'hidden' or cash_availability.app_level('dashboard') <> 'hidden');
create policy ca_insert on cash_availability.suppliers for insert to authenticated
  with check (cash_availability.app_is_admin() or cash_availability.app_can('import_payables')
    or (manual and cash_availability.app_can('add_payee') and cash_availability.app_level('suppliers') = 'edit' and not cash_availability.app_fixed_lock()
        and (cash_availability.app_can('all_lines') or coalesce(coalesce(department_id, cash_availability.app_line_dept(line_id)) = cash_availability.app_dept(), false))));
create policy ca_update on cash_availability.suppliers for update to authenticated
  using (cash_availability.app_is_admin() or cash_availability.app_can('import_payables')) with check (cash_availability.app_is_admin() or cash_availability.app_can('import_payables'));
create policy ca_delete on cash_availability.suppliers for delete to authenticated using (cash_availability.app_is_admin());

-- planned supplier payments: the department that owns the line (after Finance confirms), or a payables upload
create policy ca_read on cash_availability.payments for select to authenticated
  using (cash_availability.app_level('suppliers') <> 'hidden' or cash_availability.app_level('dashboard') <> 'hidden');
create policy ca_insert on cash_availability.payments for insert to authenticated
  with check (cash_availability.app_can_plan(supplier_id) or cash_availability.app_can('import_payables'));
create policy ca_update on cash_availability.payments for update to authenticated
  using (cash_availability.app_can_plan(supplier_id) or cash_availability.app_can('import_payables'))
  with check (cash_availability.app_can_plan(supplier_id) or cash_availability.app_can('import_payables'));
create policy ca_delete on cash_availability.payments for delete to authenticated
  using (cash_availability.app_can_plan(supplier_id) or cash_availability.app_can('import_payables'));

-- expected receipts
create policy ca_read on cash_availability.receipts for select to authenticated
  using (cash_availability.app_level('receipts') <> 'hidden' or cash_availability.app_level('dashboard') <> 'hidden');
create policy ca_write on cash_availability.receipts for all to authenticated
  using (cash_availability.app_level('receipts') = 'edit' or cash_availability.app_can('import_payables'))
  with check (cash_availability.app_level('receipts') = 'edit' or cash_availability.app_can('import_payables'));

-- fixed payments: Finance edits until confirmed; admins always
create policy ca_read on cash_availability.fixed for select to authenticated
  using (cash_availability.app_level('fixed') <> 'hidden' or cash_availability.app_level('dashboard') <> 'hidden');
create policy ca_write on cash_availability.fixed for all to authenticated
  using (cash_availability.app_is_admin() or (cash_availability.app_level('fixed') = 'edit' and not cash_availability.app_fixed_confirmed()))
  with check (cash_availability.app_is_admin() or (cash_availability.app_level('fixed') = 'edit' and not cash_availability.app_fixed_confirmed()));
create policy ca_read on cash_availability.fixed_master for select to authenticated using (cash_availability.app_level('fixed') <> 'hidden');
create policy ca_write on cash_availability.fixed_master for all to authenticated
  using (cash_availability.app_is_admin() or (cash_availability.app_level('fixed') = 'edit' and not cash_availability.app_fixed_confirmed()))
  with check (cash_availability.app_is_admin() or (cash_availability.app_level('fixed') = 'edit' and not cash_availability.app_fixed_confirmed()));

-- activity: read-only; written only by the triggers above
create policy ca_read on cash_availability.audit for select to authenticated using (cash_availability.app_level('activity') <> 'hidden');

-- ------------------------------------------------------------------ grants
grant usage on schema cash_availability to authenticated, service_role;
grant select, insert, update, delete on cash_availability.departments, cash_availability.lines, cash_availability.dept_access, cash_availability.app_users, cash_availability.settings,
  cash_availability.suppliers, cash_availability.payments, cash_availability.receipts, cash_availability.fixed, cash_availability.fixed_master to authenticated;
grant select on cash_availability.audit to authenticated;
revoke all on cash_availability.departments, cash_availability.lines, cash_availability.dept_access, cash_availability.app_users, cash_availability.settings, cash_availability.suppliers,
  cash_availability.payments, cash_availability.receipts, cash_availability.fixed, cash_availability.fixed_master, cash_availability.audit from anon;
-- the server-side user admin (api/admin-users.js) uses the service key; a custom schema does not grant it automatically
grant all on all tables in schema cash_availability to service_role;
grant usage, select on all sequences in schema cash_availability to service_role;
revoke execute on function cash_availability.tg_audit(), cash_availability.tg_guard_settings(), cash_availability.tg_keep_admin() from public;

-- ------------------------------------------------------------------ realtime (everyone sees changes live)
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['departments','lines','dept_access','app_users','settings','suppliers','payments','receipts','fixed','fixed_master','audit'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'cash_availability' and tablename = t) then
        execute format('alter publication supabase_realtime add table cash_availability.%I', t);
      end if;
    end loop;
  end if;
end $$;

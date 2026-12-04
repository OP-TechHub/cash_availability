-- =====================================================================================
-- Oceanpick Cash Availability — database update of 3 Dec 2026 (launch 2)
-- Run ONCE in the Supabase SQL editor BEFORE deploying the new app files.
-- Safe to run again. (Re-running the full supabase/schema.sql does the same.)
--   * settings.opening_note: where the opening balance came from
--     ("Cash book available · Bank_status_2026-12-03.xlsx", or "Entered by hand")
--   * the settings guard now treats opening_note like the opening balance (needs the 'period' action)
-- =====================================================================================

alter table cash_availability.settings add column if not exists opening_note text;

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
revoke execute on function cash_availability.tg_guard_settings() from public;

-- check: should return one row with the column
select column_name from information_schema.columns where table_schema = 'cash_availability' and table_name = 'settings' and column_name = 'opening_note';

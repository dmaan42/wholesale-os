-- 021_brain_phase1_followup_grants.sql — Brain Phase 1 retest fixes
-- (PR #36 staging retest, 2026-12-23).
--
-- Defect 3: follow_up_tasks was created by 019 with RLS and a policy
-- but no table GRANTs, so the signed-in app failed with 42501
-- "permission denied for table follow_up_tasks" — the same class of
-- bug 017 fixed for the 001-016 tables (RLS decides which rows a role
-- may touch; it does not grant the underlying table privilege). State
-- the grants explicitly, following 017's pattern.
--
-- Defect 2: "Start follow-up plan" failed with "Could not find the
-- 'note' column of 'follow_up_tasks' in the schema cache". Migration
-- 019 and the app both use `note`; this normalizes any database whose
-- table took a different shape (a `notes` column, or the column
-- missing) to that one column, and asks PostgREST to reload its
-- schema cache so the column and the 019 columns generally are
-- visible without waiting for a restart.
--
-- Audit of 019/020's other new objects: the leads/buyers columns ride
-- on tables whose grants 017 already states, and the signal_count
-- trigger needs no caller privilege to fire — only follow_up_tasks
-- was missing grants. Following 017's rule for trigger functions, the
-- sync function gets no direct EXECUTE either.
--
-- Safe to re-run.

-- ===================== follow_up_tasks grants =====================
revoke all on table public.follow_up_tasks
  from public, anon, authenticated, service_role;

-- The browser client reads, creates, updates (complete/cancel) and
-- deletes tasks, always constrained by the own-rows RLS policy.
grant select, insert, update, delete on table public.follow_up_tasks
  to authenticated;

-- No anon access, and no service-role grant: no server route or
-- webhook touches follow_up_tasks (017's rule — grant only the
-- operations the code actually performs).

-- ================= trigger function: not an RPC =================
revoke all on function public.sync_lead_signal_count()
  from public, anon, authenticated, service_role;

-- ===================== note column normalize =====================
do $$
begin
  -- A stray `notes` column and no `note`: rename it to the name
  -- 019 and the app use.
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'follow_up_tasks'
       and column_name = 'notes'
  ) and not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'follow_up_tasks'
       and column_name = 'note'
  ) then
    alter table public.follow_up_tasks rename column notes to note;
  end if;

  -- Neither name present: add the column 019 defines.
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'follow_up_tasks'
       and column_name = 'note'
  ) then
    alter table public.follow_up_tasks add column note text default '';
  end if;

  -- Both present: backfill the app's column from the stray one,
  -- then drop the stray.
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'follow_up_tasks'
       and column_name = 'notes'
  ) then
    update public.follow_up_tasks
       set note = notes
     where (note is null or note = '')
       and notes is not null and notes <> '';
    alter table public.follow_up_tasks drop column notes;
  end if;
end;
$$;

alter table public.follow_up_tasks alter column note set default '';

-- Make PostgREST pick up the column/grants now instead of at its
-- next scheduled schema reload.
notify pgrst, 'reload schema';

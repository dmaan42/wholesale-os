-- 022_brain_phase1_round2_convergence.sql — Brain Phase 1, fix round 2.
--
-- Why this exists: the PR #37 staging retest proved the staging
-- database does NOT match the repo's 019/020. Staging was migrated
-- with an earlier draft of the Phase 1 schema (applied during the
-- Phase 1 build, before the files were finalized), and 019's
-- CREATE TABLE IF NOT EXISTS then no-opped over the draft table:
--   * leads.follow_up_bucket (and follow_up_stopped_reason) missing,
--     so every app lead insert/update — all of which carry those
--     fields — errored in PostgREST. PR #37 removed the silent-strip
--     retries that had been masking exactly this, which is why lead
--     saves, the Add Lead button and plan-start all failed at once.
--   * follow_up_tasks status check allowed ('pending','done',
--     'cancelled') — British spelling, no 'skipped' — while the app
--     and repo 019 write 'canceled'. Every stop/skip write violated it.
--   * follow_up_tasks carried an outcome check the repo never
--     defined, and it rejected outcome='done', breaking the Done button.
--
-- This migration CONVERGES any database — fresh, repo-migrated, or
-- draft-migrated — onto the one canonical Phase 1 schema defined by
-- the repo files (019/020/021) and src/lib/types.ts. It re-asserts
-- every column, constraint, trigger, policy and grant; normalizes
-- drifted data BEFORE re-adding checks; and is safe to re-run.
--
-- Canonical vocabularies (deliberate choice: the DB converges to the
-- app/repo, not the other way round — types.ts and repo 019 are the
-- shipped contract, the draft spelling never shipped):
--   follow_up_tasks.status  in ('pending','done','skipped','canceled')
--   follow_up_tasks.outcome in ('done','no_answer','replied',
--                               'opt_out','skipped') or null
--   follow_up_tasks.kind    in ('call','mail')
--   leads.follow_up_bucket  in ('price_too_high','needs_time','ghost')
--                               or null

-- ============================ leads =================================
-- Re-assert every 019 column (repairs the missing bucket columns).
alter table leads
  add column if not exists distress_signals text[] not null default '{}',
  add column if not exists signal_count integer not null default 0,
  add column if not exists distress_score smallint,
  add column if not exists distress_score_verified boolean not null default false,
  add column if not exists follow_up_bucket text,
  add column if not exists follow_up_stopped_reason text;

-- Normalize drifted data before the checks go back on.
update leads
  set follow_up_bucket = null
  where follow_up_bucket is not null
    and follow_up_bucket not in ('price_too_high', 'needs_time', 'ghost');
update leads
  set distress_score = null
  where distress_score is not null
    and (distress_score < 0 or distress_score > 100);

alter table leads drop constraint if exists leads_distress_score_range;
alter table leads add constraint leads_distress_score_range
  check (distress_score is null or (distress_score >= 0 and distress_score <= 100));

alter table leads drop constraint if exists leads_follow_up_bucket_check;
alter table leads add constraint leads_follow_up_bucket_check
  check (
    follow_up_bucket is null
    or follow_up_bucket in ('price_too_high', 'needs_time', 'ghost')
  );

-- Signal-count trigger, exactly as 019 defines it.
create or replace function public.sync_lead_signal_count()
returns trigger as $$
begin
  new.signal_count = coalesce(array_length(new.distress_signals, 1), 0);
  return new;
end;
$$ language plpgsql;

drop trigger if exists leads_sync_signal_count on leads;
create trigger leads_sync_signal_count
  before insert or update of distress_signals on leads
  for each row execute procedure public.sync_lead_signal_count();

update leads
  set signal_count = coalesce(array_length(distress_signals, 1), 0)
  where signal_count <> coalesce(array_length(distress_signals, 1), 0);

create index if not exists leads_signal_count_idx
  on leads (user_id, signal_count desc);

-- Grants, exactly 017's set for leads.
revoke all on table public.leads
  from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.leads to authenticated;
grant select, update on table public.leads to service_role;

-- A trigger function is not an RPC (017/021 rule).
revoke all on function public.sync_lead_signal_count()
  from public, anon, authenticated, service_role;

-- ============================ buyers ================================
-- Re-assert every 020 column + check.
alter table buyers
  add column if not exists areas text[] not null default '{}',
  add column if not exists min_price numeric,
  add column if not exists max_price numeric,
  add column if not exists property_types text[] not null default '{}',
  add column if not exists takes_assignments boolean not null default false;

update buyers
  set min_price = null
  where min_price is not null and min_price < 0;
update buyers
  set max_price = null
  where max_price is not null and max_price < 0;
update buyers
  set max_price = null
  where min_price is not null and max_price is not null
    and max_price < min_price;

alter table buyers drop constraint if exists buyers_price_range_check;
alter table buyers add constraint buyers_price_range_check
  check (
    (min_price is null or min_price >= 0)
    and (max_price is null or max_price >= 0)
    and (min_price is null or max_price is null or max_price >= min_price)
  );

create index if not exists buyers_user_max_price_idx
  on buyers (user_id, max_price desc);

-- Grants, exactly 017's set for buyers (the UI never edits a buyer).
revoke all on table public.buyers
  from public, anon, authenticated, service_role;
grant select, insert, delete on table public.buyers to authenticated;

-- ========================= follow_up_tasks ==========================
-- Canonical table (019's shape) for databases that never got it.
create table if not exists follow_up_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  lead_id uuid not null references leads(id) on delete cascade,
  kind text not null check (kind in ('call', 'mail')),
  due_date date not null,
  note text default '',
  status text not null default 'pending'
    check (status in ('pending', 'done', 'skipped', 'canceled')),
  outcome text,
  created_at timestamptz default now(),
  completed_at timestamptz
);

-- Every column, for draft-shaped tables the CREATE above no-opped over.
alter table follow_up_tasks
  add column if not exists user_id uuid,
  add column if not exists lead_id uuid,
  add column if not exists kind text,
  add column if not exists due_date date,
  add column if not exists note text default '',
  add column if not exists status text default 'pending',
  add column if not exists outcome text,
  add column if not exists created_at timestamptz default now(),
  add column if not exists completed_at timestamptz;

-- The lead FK must cascade: deleting a lead deletes its plan. A draft
-- table may carry the FK with a different delete action (which is one
-- way an in-app lead delete can fail once tasks exist) — rebuild it
-- if it is missing or not cascading.
do $$
declare
  fk_name text;
  fk_deltype "char";
begin
  select con.conname, con.confdeltype
    into fk_name, fk_deltype
    from pg_constraint con
   where con.conrelid = 'public.follow_up_tasks'::regclass
     and con.contype = 'f'
     and con.confrelid = 'public.leads'::regclass
   limit 1;
  if fk_name is null then
    alter table public.follow_up_tasks
      add constraint follow_up_tasks_lead_id_fk
      foreign key (lead_id) references public.leads(id) on delete cascade;
  elsif fk_deltype <> 'c' then
    execute format('alter table public.follow_up_tasks drop constraint %I', fk_name);
    alter table public.follow_up_tasks
      add constraint follow_up_tasks_lead_id_fk
      foreign key (lead_id) references public.leads(id) on delete cascade;
  end if;
end;
$$;

-- Normalize drifted data BEFORE the canonical checks go on: the
-- draft spelling becomes the canonical one; any other unknown status
-- is a stopped task by definition, so it lands on 'canceled'; an
-- outcome outside the app's vocabulary carries no meaning the app can
-- render, so it is cleared rather than guessed at.
update follow_up_tasks set status = 'canceled' where status = 'cancelled';
update follow_up_tasks
  set status = 'canceled'
  where status is null
     or status not in ('pending', 'done', 'skipped', 'canceled');
update follow_up_tasks
  set outcome = null
  where outcome is not null
    and outcome not in ('done', 'no_answer', 'replied', 'opt_out', 'skipped');
update follow_up_tasks
  set kind = 'call'
  where kind is null or kind not in ('call', 'mail');

-- Drop EVERY existing check constraint on the table (whatever the
-- draft named them or allowed) and re-add the canonical three.
do $$
declare
  con_name text;
begin
  for con_name in
    select con.conname
      from pg_constraint con
     where con.conrelid = 'public.follow_up_tasks'::regclass
       and con.contype = 'c'
  loop
    execute format('alter table public.follow_up_tasks drop constraint %I', con_name);
  end loop;
end;
$$;

alter table follow_up_tasks
  add constraint follow_up_tasks_kind_check
  check (kind in ('call', 'mail'));
alter table follow_up_tasks
  add constraint follow_up_tasks_status_check
  check (status in ('pending', 'done', 'skipped', 'canceled'));
alter table follow_up_tasks
  add constraint follow_up_tasks_outcome_check
  check (
    outcome is null
    or outcome in ('done', 'no_answer', 'replied', 'opt_out', 'skipped')
  );

alter table follow_up_tasks enable row level security;
drop policy if exists "users manage own follow_up_tasks" on follow_up_tasks;
create policy "users manage own follow_up_tasks" on follow_up_tasks
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create index if not exists follow_up_tasks_user_id_idx
  on follow_up_tasks (user_id);
create index if not exists follow_up_tasks_lead_id_idx
  on follow_up_tasks (lead_id);
create index if not exists follow_up_tasks_due_idx
  on follow_up_tasks (user_id, status, due_date);

-- Grants, exactly 021's set (RLS still scopes rows to the owner; no
-- anon or service-role grant — no server code touches this table).
revoke all on table public.follow_up_tasks
  from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.follow_up_tasks
  to authenticated;

-- Make PostgREST pick up the columns/constraints/grants now instead
-- of at its next scheduled schema reload (the stale-cache failure
-- behind the original 'note'/'follow_up_bucket' schema-cache errors).
notify pgrst, 'reload schema';

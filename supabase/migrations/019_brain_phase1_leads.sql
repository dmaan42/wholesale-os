-- 019_brain_phase1_leads.sql — Brain Phase 1: structured distress
-- signals + super-stack count, per-property distress score, and the
-- follow-up cadence (call/mail tasks only — nothing sends itself).
--
-- Safe to re-run: IF NOT EXISTS / DROP ... IF EXISTS throughout.

-- ===================== leads: signal + score fields =====================
alter table leads
  add column if not exists distress_signals text[] not null default '{}',
  add column if not exists signal_count integer not null default 0,
  add column if not exists distress_score smallint,
  add column if not exists distress_score_verified boolean not null default false,
  add column if not exists follow_up_bucket text,
  add column if not exists follow_up_stopped_reason text;

-- Distress score is a 0-100 scale (or unset).
alter table leads drop constraint if exists leads_distress_score_range;
alter table leads add constraint leads_distress_score_range
  check (distress_score is null or (distress_score >= 0 and distress_score <= 100));

-- Follow-up buckets mirror the three reasons a live lead stalls.
alter table leads drop constraint if exists leads_follow_up_bucket_check;
alter table leads add constraint leads_follow_up_bucket_check
  check (
    follow_up_bucket is null
    or follow_up_bucket in ('price_too_high', 'needs_time', 'ghost')
  );

-- Keep signal_count in sync with distress_signals no matter which
-- writer (app, import route, drive captures) touches the row.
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

-- Backfill for rows that already carry signals.
update leads
  set signal_count = coalesce(array_length(distress_signals, 1), 0)
  where signal_count <> coalesce(array_length(distress_signals, 1), 0);

create index if not exists leads_signal_count_idx
  on leads (user_id, signal_count desc);

-- ========================= follow_up_tasks =========================
-- One row per scheduled follow-up touch. kind is 'call' or 'mail'
-- only — there is deliberately no SMS/AI kind. Creating a task never
-- sends anything; the user works the list by hand.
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

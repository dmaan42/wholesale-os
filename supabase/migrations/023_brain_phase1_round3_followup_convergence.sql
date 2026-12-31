-- 023_brain_phase1_round3_followup_convergence.sql — Brain Phase 1, fix round 3.
--
-- Why this exists: the PR #38 staging retest (2026-12-31) passed lead
-- CRUD, edit persistence, the signal filter, delete and /dispo, but
-- "Start follow-up plan" failed with:
--   null value in column "week_number" of relation "follow_up_tasks"
--   violates not-null constraint
--
-- A read-only audit of the live staging database (2026-12-31) showed
-- why: staging's follow_up_tasks is the earlier DRAFT table, and it
-- carries draft-only artifacts that neither the app nor the canonical
-- schema (019/020/021/022) define:
--   * week_number integer NOT NULL — the app never writes it; a plan
--     insert supplies only kind/due_date/note per task, with the
--     cadence carried by due_date alone.
--   * UNIQUE (lead_id, kind, week_number) — with week_number left at
--     its draft default, a plan's repeated call/mail tasks for one
--     lead would collide on this constraint even if the NOT NULL
--     were satisfied.
--   * id default nextval('follow_up_tasks_id_seq') on a uuid column —
--     the canonical default is gen_random_uuid().
-- Migration 022 converged columns, check constraints, the FK action,
-- policies and grants (the audit confirms those are canonical), but
-- it never dropped draft-only columns or unique constraints.
--
-- This migration removes exactly those draft artifacts. Dropping the
-- column also drops the unique constraint that references it; the
-- explicit constraint drop first keeps the intent readable in logs.
-- Safe to re-run; a database built purely from the repo migrations
-- (which never had week_number) is a no-op.

alter table follow_up_tasks
  drop constraint if exists follow_up_tasks_lead_id_kind_week_number_key;

alter table follow_up_tasks
  drop column if exists week_number;

-- A draft-era check constraint of this name was seen in one audit
-- read and absent in the next; drop it if it exists so the check
-- vocabulary stays exactly the canonical three from 022.
alter table follow_up_tasks
  drop constraint if exists follow_up_tasks_completed_at_status_check;

-- Canonical id default (gen_random_uuid(), as 019 defines the table).
alter table follow_up_tasks
  alter column id set default gen_random_uuid();

-- Make PostgREST pick up the change now instead of at its next
-- scheduled schema reload.
notify pgrst, 'reload schema';

-- 018_cascade_delete_tenant_trigger.sql — let account deletion cascade.
--
-- Staging proved the bug on 2026-12-14: 017 applied twice, then deleting
-- the fake auth.users failed in cleanup with P0001 "campaign not found"
-- from validate_child_lead_tenant(), during the foreign-key action
-- UPDATE campaign_contacts SET lead_id = NULL. No PASS was returned.
--
-- Root cause: 015 looked the campaign up before checking the lead, even
-- when the new lead_id was null. Deleting a user cascades to their leads
-- and to all four campaign tables, and Postgres does not promise an order
-- among those queued foreign-key actions: a campaign row can already be
-- gone when the lead's ON DELETE SET NULL update reaches a child row whose
-- own cascade delete is still queued. Demanding the campaign at that
-- moment blocks a legitimate account deletion. This is a real deletion
-- bug, not a test artifact, so it is fixed here rather than in the harness.
--
-- The fix is deliberately the narrowest one. The campaign lookup is
-- skipped only for an UPDATE that nulls the lead while leaving
-- campaign_id exactly as it was -- precisely the ON DELETE SET NULL shape
-- (and a direct "unlink this lead" update). Everything else keeps the
-- full 015 check:
--   * INSERT, null lead or not: campaign must exist (and the FK plus,
--     for clients, RLS WITH CHECK still govern which campaign it is).
--   * Any campaign_id change, null lead or not: new campaign must exist.
--   * Any non-null lead_id: lead must belong to the campaign owner, so
--     cross-tenant inserts, lead swaps, and campaign moves stay refused
--     for clients and the service role alike.
-- A same-campaign nulling update cannot create a cross-tenant link --
-- it only removes one -- and for clients RLS USING/WITH CHECK still
-- require the campaign to be their own.
--
-- Audit of the other triggers and ON DELETE actions (no change needed):
--   * validate_owned_lead_tenant (016) already passes a null lead without
--     any lookup, so call_logs/skip_trace_usage survive lead deletion and
--     user/profile cascades.
--   * campaign_contacts.call_log_id and call_logs.campaign_id are
--     ON DELETE SET NULL columns outside their tenant triggers' column
--     lists, so those nullings never fire a tenant check.
--   * protect_profile_columns is BEFORE UPDATE only; profile deletion is
--     the auth.users cascade. handle_new_user and touch_updated_at never
--     run on delete.
--   * Children cascade from their campaign; leads, buyers, call logs,
--     campaigns, and profiles cascade from auth.users; skip-trace usage
--     cascades from profiles. public_leads and stripe_webhook_events have
--     no user foreign key.
--
-- Safe to re-run. NOT applied by this change; staging must prove it first.

create or replace function public.validate_child_lead_tenant()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
begin
  if tg_table_name not in (
    'email_recipients', 'mail_pieces', 'sms_recipients', 'campaign_contacts'
  ) then
    raise exception 'unsupported child table %', tg_table_name;
  end if;

  -- ON DELETE SET NULL shape only: unlinking the lead without moving the
  -- row. During a user-deletion cascade the campaign may already be gone
  -- with this row's own cascade delete still queued, so do not demand it.
  if tg_op = 'UPDATE'
     and new.lead_id is null
     and new.campaign_id is not distinct from old.campaign_id then
    return new;
  end if;

  if tg_table_name = 'email_recipients' then
    select user_id into v_owner from public.email_campaigns where id = new.campaign_id;
  elsif tg_table_name = 'mail_pieces' then
    select user_id into v_owner from public.mail_campaigns where id = new.campaign_id;
  elsif tg_table_name = 'sms_recipients' then
    select user_id into v_owner from public.sms_campaigns where id = new.campaign_id;
  else
    select user_id into v_owner from public.campaigns where id = new.campaign_id;
  end if;
  if v_owner is null then
    raise exception 'campaign not found';
  end if;
  if new.lead_id is not null and not exists (
    select 1 from public.leads where id = new.lead_id and user_id = v_owner
  ) then
    raise exception 'lead does not belong to campaign owner';
  end if;
  return new;
end;
$$;

-- CREATE OR REPLACE keeps existing privileges, but state the 017 boundary
-- explicitly anyway: a trigger function is not an RPC, and firing a
-- trigger does not require the caller to hold EXECUTE. The 015 trigger
-- definitions themselves are unchanged.
revoke all on function public.validate_child_lead_tenant()
  from public, anon, authenticated, service_role;

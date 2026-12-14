-- 015_security_hardening.sql — forward security fix for Phase 0.
-- Why a new migration instead of rewriting 010-014: 001-009 already exist
-- in production and 010-014 may be reviewed/applied as written. One
-- forward migration makes fresh staging and an existing database converge
-- to the same safe state, and keeps the PR review honest. Safe to re-run.
-- NOT applied by this change; staging must prove it first.

-- ============================ profiles ============================
-- Users may see their own non-secret settings and change only their name
-- directly. Billing/identity and provider secrets are server-only:
-- authenticated/anon get no table-wide grant and no secret-column grant.
-- Provider settings go through /api/provider-settings (service role,
-- allowlisted columns, secrets are never returned). Secrets remain
-- plaintext at rest in Postgres for now; Vault/encryption is a separate
-- launch decision and is NOT claimed here.
revoke all on table public.profiles from anon, authenticated;
grant select (
  id, email, full_name, subscription_status, created_at,
  bland_from_number, elevenlabs_agent_id, elevenlabs_phone_number_id,
  twilio_account_sid, twilio_caller_number, twilio_phone_number,
  resend_from_email, resend_from_name, business_address
) on public.profiles to authenticated;
grant update (full_name) on public.profiles to authenticated;

-- Defense in depth if grants are ever widened by accident: a signed-in
-- user (auth.uid() present) can never change identity, billing, or
-- secret columns. Service-role/server work has no auth.uid().
create or replace function public.protect_profile_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and (
    new.id is distinct from old.id or
    new.email is distinct from old.email or
    new.stripe_customer_id is distinct from old.stripe_customer_id or
    new.subscription_status is distinct from old.subscription_status or
    new.created_at is distinct from old.created_at or
    new.vapi_api_key is distinct from old.vapi_api_key or
    new.bland_api_key is distinct from old.bland_api_key or
    new.batchdata_api_key is distinct from old.batchdata_api_key or
    new.elevenlabs_api_key is distinct from old.elevenlabs_api_key or
    new.twilio_auth_token is distinct from old.twilio_auth_token or
    new.resend_api_key is distinct from old.resend_api_key or
    new.lob_api_key is distinct from old.lob_api_key
  ) then
    raise exception 'protected profile columns are server-only';
  end if;
  return new;
end;
$$;
revoke all on function public.protect_profile_columns() from public, anon, authenticated;
drop trigger if exists profiles_protect_columns on public.profiles;
create trigger profiles_protect_columns
  before update on public.profiles
  for each row execute function public.protect_profile_columns();

-- Fix the old 'triage' default without rewriting existing billing state.
-- 'trial' (not Stripe's 'trialing') so the app still applies its 14-day age check.
alter table public.profiles alter column subscription_status set default 'trial';

-- ====================== tenant-safe child rows ======================
-- RLS is bypassed by the service role, so triggers enforce the invariant
-- for every writer: a recipient/contact lead must belong to the campaign
-- owner (or be null).
create or replace function public.validate_child_lead_tenant()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
begin
  if tg_table_name = 'email_recipients' then
    select user_id into v_owner from public.email_campaigns where id = new.campaign_id;
  elsif tg_table_name = 'mail_pieces' then
    select user_id into v_owner from public.mail_campaigns where id = new.campaign_id;
  elsif tg_table_name = 'sms_recipients' then
    select user_id into v_owner from public.sms_campaigns where id = new.campaign_id;
  elsif tg_table_name = 'campaign_contacts' then
    select user_id into v_owner from public.campaigns where id = new.campaign_id;
  else
    raise exception 'unsupported child table %', tg_table_name;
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
revoke all on function public.validate_child_lead_tenant() from public, anon, authenticated;

drop trigger if exists email_recipients_tenant on public.email_recipients;
create trigger email_recipients_tenant before insert or update of campaign_id, lead_id
  on public.email_recipients for each row execute function public.validate_child_lead_tenant();
drop trigger if exists mail_pieces_tenant on public.mail_pieces;
create trigger mail_pieces_tenant before insert or update of campaign_id, lead_id
  on public.mail_pieces for each row execute function public.validate_child_lead_tenant();
drop trigger if exists sms_recipients_tenant on public.sms_recipients;
create trigger sms_recipients_tenant before insert or update of campaign_id, lead_id
  on public.sms_recipients for each row execute function public.validate_child_lead_tenant();
drop trigger if exists campaign_contacts_tenant on public.campaign_contacts;
create trigger campaign_contacts_tenant before insert or update of campaign_id, lead_id
  on public.campaign_contacts for each row execute function public.validate_child_lead_tenant();

-- Also tighten client RLS WITH CHECK (triggers above cover service role).
drop policy if exists "users manage own email recipients" on public.email_recipients;
create policy "users manage own email recipients" on public.email_recipients
  for all using (exists (select 1 from public.email_campaigns c where c.id = campaign_id and c.user_id = auth.uid()))
  with check (exists (select 1 from public.email_campaigns c where c.id = campaign_id and c.user_id = auth.uid()
    and (lead_id is null or exists (select 1 from public.leads l where l.id = lead_id and l.user_id = c.user_id))));
drop policy if exists "users manage own mail pieces" on public.mail_pieces;
create policy "users manage own mail pieces" on public.mail_pieces
  for all using (exists (select 1 from public.mail_campaigns c where c.id = campaign_id and c.user_id = auth.uid()))
  with check (exists (select 1 from public.mail_campaigns c where c.id = campaign_id and c.user_id = auth.uid()
    and (lead_id is null or exists (select 1 from public.leads l where l.id = lead_id and l.user_id = c.user_id))));
drop policy if exists "users manage own sms recipients" on public.sms_recipients;
create policy "users manage own sms recipients" on public.sms_recipients
  for all using (exists (select 1 from public.sms_campaigns c where c.id = campaign_id and c.user_id = auth.uid()))
  with check (exists (select 1 from public.sms_campaigns c where c.id = campaign_id and c.user_id = auth.uid()
    and (lead_id is null or exists (select 1 from public.leads l where l.id = lead_id and l.user_id = c.user_id))));

-- Public unsubscribe: recipient UUID is the capability, but the lead is
-- only touched when it belongs to that campaign's owner.
create or replace function public.unsubscribe_email_recipient(recipient_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lead_id uuid;
  v_owner uuid;
begin
  update public.email_recipients r
    set status = 'unsubscribed'
    from public.email_campaigns c
    where r.id = recipient_id and c.id = r.campaign_id
    returning r.lead_id, c.user_id into v_lead_id, v_owner;
  if v_lead_id is not null then
    update public.leads set email_unsubscribed = true
      where id = v_lead_id and user_id = v_owner;
  end if;
end;
$$;
revoke all on function public.unsubscribe_email_recipient(uuid) from public;
grant execute on function public.unsubscribe_email_recipient(uuid) to anon, authenticated, service_role;

-- ============================ SMS counters ============================
create or replace function public.increment_sms_delivered(campaign_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.sms_campaigns
    set delivered_count = delivered_count + 1, updated_at = now()
    where id = campaign_id;
end;
$$;
revoke all on function public.increment_sms_delivered(uuid) from public, anon, authenticated;
grant execute on function public.increment_sms_delivered(uuid) to service_role;

-- Idempotent, tenant-scoped status callback. The counter moves only on
-- the first transition into delivered; delivered never regresses.
create or replace function public.apply_sms_delivery_status(
  p_owner_id uuid, p_twilio_sid text, p_status text, p_error text default null
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_campaign uuid;
  v_old text;
begin
  if p_status not in ('delivered', 'failed') then return false; end if;
  select r.campaign_id, r.status into v_campaign, v_old
    from public.sms_recipients r
    join public.sms_campaigns c on c.id = r.campaign_id
    where r.twilio_sid = p_twilio_sid and c.user_id = p_owner_id
    limit 1
    for update of r;
  if v_campaign is null or v_old = p_status or v_old = 'delivered' then
    return false;
  end if;
  update public.sms_recipients
    set status = p_status, error = p_error
    where twilio_sid = p_twilio_sid and campaign_id = v_campaign;
  if p_status = 'delivered' then
    update public.sms_campaigns
      set delivered_count = delivered_count + 1, updated_at = now()
      where id = v_campaign and user_id = p_owner_id;
  end if;
  return true;
end;
$$;
revoke all on function public.apply_sms_delivery_status(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.apply_sms_delivery_status(uuid, text, text, text) to service_role;
create index if not exists sms_recipients_twilio_sid_idx on public.sms_recipients(twilio_sid);

-- ============================ drive photos ============================
-- Private bucket, own-folder only. The app stores object paths and mints
-- short-lived signed URLs; no public URLs.
insert into storage.buckets (id, name, public)
values ('drive-photos', 'drive-photos', false)
on conflict (id) do update set public = false;
drop policy if exists "drive-photos: users read own" on storage.objects;
create policy "drive-photos: users read own" on storage.objects
  for select to authenticated
  using (bucket_id = 'drive-photos' and auth.uid()::text = (storage.foldername(name))[1]);
drop policy if exists "drive-photos: users upload own" on storage.objects;
create policy "drive-photos: users upload own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'drive-photos' and auth.uid()::text = (storage.foldername(name))[1]);
drop policy if exists "drive-photos: users delete own" on storage.objects;
create policy "drive-photos: users delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'drive-photos' and auth.uid()::text = (storage.foldername(name))[1]);

-- ============================ public_leads ============================
-- Matches /api/public-lead exactly. Anonymous visitors may submit a new
-- lead and nothing else; reading is server/service-role only.
create table if not exists public.public_leads (
  id uuid primary key default gen_random_uuid(),
  owner_name text not null default '',
  phone text not null default '',
  email text not null default '',
  address text not null default '',
  city text not null default '',
  state text not null default '',
  zip text not null default '',
  motivation text not null default '',
  notes text not null default '',
  status text not null default 'new',
  created_at timestamptz not null default now()
);
alter table public.public_leads add column if not exists owner_name text not null default '';
alter table public.public_leads add column if not exists phone text not null default '';
alter table public.public_leads add column if not exists email text not null default '';
alter table public.public_leads add column if not exists address text not null default '';
alter table public.public_leads add column if not exists city text not null default '';
alter table public.public_leads add column if not exists state text not null default '';
alter table public.public_leads add column if not exists zip text not null default '';
alter table public.public_leads add column if not exists motivation text not null default '';
alter table public.public_leads add column if not exists notes text not null default '';
alter table public.public_leads add column if not exists status text not null default 'new';
alter table public.public_leads add column if not exists created_at timestamptz not null default now();
alter table public.public_leads enable row level security;
revoke all on table public.public_leads from anon, authenticated;
grant insert on public.public_leads to anon;
drop policy if exists "anon submit public lead" on public.public_leads;
create policy "anon submit public lead" on public.public_leads
  for insert to anon
  with check (
    status = 'new'
    and length(owner_name) <= 300 and length(phone) <= 300
    and length(email) <= 300 and length(address) <= 300
    and length(city) <= 300 and length(state) <= 300
    and length(zip) <= 300 and length(motivation) <= 300
    and length(notes) <= 2000
  );

-- ========================= Stripe idempotency =========================
create table if not exists public.stripe_webhook_events (
  id text primary key,
  type text not null,
  processed_at timestamptz not null default now()
);
alter table public.stripe_webhook_events enable row level security;
revoke all on table public.stripe_webhook_events from anon, authenticated;

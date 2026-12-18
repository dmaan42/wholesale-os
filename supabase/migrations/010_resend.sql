-- 010_resend.sql — per-user Resend credentials + bulk email campaigns.
-- Each customer connects their own Resend account in Settings; sending
-- is billed to THEIR Resend account, never the app owner's.
-- Existing RLS policies ("users read own profile" / "users update own profile")
-- already cover the new profiles columns: a user can only read/write their own keys.
-- Safe to re-run: uses IF NOT EXISTS.

alter table profiles add column if not exists resend_api_key text;
alter table profiles add column if not exists resend_from_email text;
alter table profiles add column if not exists resend_from_name text;
alter table profiles add column if not exists business_address text;

-- Opt-out flag for CAN-SPAM compliance. Campaigns skip unsubscribed leads.
alter table leads add column if not exists email_unsubscribed boolean not null default false;
create index if not exists leads_email_unsubscribed_idx on leads(email_unsubscribed);

-- ========================= email_campaigns =========================
create table if not exists email_campaigns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null default '',
  subject text not null default '',
  body_html text not null default '',
  from_email text not null default '',
  from_name text not null default '',
  status text not null default 'sending', -- sending|completed|failed
  total_recipients int not null default 0,
  sent_count int not null default 0,
  failed_count int not null default 0,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
alter table email_campaigns enable row level security;
drop policy if exists "users manage own email campaigns" on email_campaigns;
create policy "users manage own email campaigns" on email_campaigns
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create index if not exists email_campaigns_user_id_idx on email_campaigns(user_id);

-- ========================= email_recipients ========================
create table if not exists email_recipients (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references email_campaigns(id) on delete cascade,
  lead_id uuid references leads(id) on delete set null,
  email text not null default '',
  status text not null default 'queued', -- queued|sent|failed|bounced|delivered|unsubscribed
  error text default '',
  resend_id text default '',
  created_at timestamptz default now()
);
alter table email_recipients enable row level security;
drop policy if exists "users manage own email recipients" on email_recipients;
create policy "users manage own email recipients" on email_recipients
  for all using (
    exists (
      select 1 from email_campaigns c
      where c.id = email_recipients.campaign_id and c.user_id = auth.uid()
    )
  ) with check (
    exists (
      select 1 from email_campaigns c
      where c.id = email_recipients.campaign_id and c.user_id = auth.uid()
    )
  );
create index if not exists email_recipients_campaign_id_idx on email_recipients(campaign_id);

-- ================== public unsubscribe (SECURITY DEFINER) ==========
-- The unsubscribe link in every email hits /api/email-unsubscribe?r=<id>
-- with no signed-in user. This function lets that public endpoint mark the
-- recipient unsubscribed and opt the lead out of future emails, without
-- opening broad RLS policies. The recipient UUID is unguessable.
create or replace function unsubscribe_email_recipient(recipient_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lead_id uuid;
begin
  update email_recipients
    set status = 'unsubscribed'
    where id = recipient_id
    returning lead_id into v_lead_id;
  if v_lead_id is not null then
    update leads set email_unsubscribed = true where id = v_lead_id;
  end if;
end;
$$;

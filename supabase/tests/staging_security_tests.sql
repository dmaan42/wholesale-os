-- wholesaleOS staging-only fake-account database security tests.
--
-- WHAT THIS PROVES (when it returns PASS in the staging project):
--   RLS/column-grant/trigger behaviour inside Postgres for simulated
--   anon and authenticated roles, tenant-scoped unsubscribe, SMS delivery
--   idempotency at the SQL function level, and drive-photo storage
--   metadata only (private bucket plus the exact own-folder policies).
--
-- WHAT THIS CANNOT PROVE:
--   Real Supabase Auth signup/login or JWT issuance, PostgREST/API-route
--   behaviour, actual Storage object upload/read/delete isolation,
--   signed-URL minting or expiry, Stripe, Twilio signatures,
--   Resend/Lob/BatchData, Vercel env wiring, or production. Those need the
--   separate app-level staging tests in the staging test plan.
--
-- HOW TO RUN (staging project ONLY, ref vmenmsgoesfshudbdsxx):
--   1. Open that project in the Supabase dashboard and confirm the ref in
--      the URL is vmenmsgoesfshudbdsxx. Never run this in production
--      (awwtlkreomchzwtqcdys). The guard below is an operator assertion;
--      Postgres itself cannot see the Supabase project ref, so checking
--      the dashboard ref is a required human/browser step.
--   2. In ONE SQL Editor query, put this exact line first, then this whole
--      file, and run it once:
--        select set_config('wholesaleos.staging_guard',
--                          'vmenmsgoesfshudbdsxx', false);
--      Without that line this file aborts before touching any data.
--   3. If the SQL Editor warns that the temp results table has no RLS,
--      choose "Run without RLS". It is a session-private pg_temp table,
--      not a public/API table; do not let the editor rewrite this file.
--   4. Expected final row: PASS, 10 sections passed of 10.
--      Any assertion failure raises an error, the transaction rolls back,
--      and no PASS is returned.
--
-- Fake data only: fixed UUIDs, example.invalid addresses, obviously fake
-- secret strings. Everything runs in one transaction, fake rows/users are
-- deleted before commit, and a re-run first deletes the same fixed IDs,
-- so it is repeatable after a failed, rolled-back run too. No provider is
-- contacted.
--
-- Storage is deliberately metadata-only here. Real Supabase staging
-- (2026-12-14) refused a direct deletion in storage.objects with 42501:
-- "Direct deletion from storage tables is not allowed. Use Storage API
-- instead." This harness does not bypass that protection and never writes
-- to storage.objects, so it cannot leave orphan fake objects. Object
-- isolation and signed URLs must be proven through the real Storage
-- API/app with two signed-in fake accounts.
--
-- Assumptions (least-brittle choices, documented on purpose):
--   * auth.users is seeded with only long-stable columns (id, aud, role,
--     email, raw_app_meta_data, raw_user_meta_data, created_at,
--     updated_at). The 001 trigger then creates the profiles. If a future
--     GoTrue schema makes another column NOT NULL without a default, the
--     setup section will fail loudly and roll back; create the two users
--     through Supabase Auth instead and adjust the UUIDs.
--   * Role simulation uses SET LOCAL ROLE plus request.jwt.claims, the
--     same claims auth.uid() reads. The SQL Editor session user can reset
--     back to itself after each simulated role.

drop table if exists pg_temp.wholesaleos_staging_results;
create temp table wholesaleos_staging_results (section text primary key);

begin;

-- Start from a clean simulated identity even if this SQL Editor session
-- was reused; each role section sets and then clears its own claims.
select set_config('request.jwt.claims', '', true);
select set_config('request.jwt.claim.sub', '', true);

-- ==================== 01 guard and metadata ====================
do $$
declare
  v_count int;
begin
  if current_setting('wholesaleos.staging_guard', true)
       is distinct from 'vmenmsgoesfshudbdsxx' then
    raise exception
      'REFUSING TO RUN: wholesaleos.staging_guard is not set to the staging ref vmenmsgoesfshudbdsxx';
  end if;

  select count(*) into v_count
  from unnest(array[
    'profiles','leads','buyers','call_logs','campaigns','campaign_contacts',
    'skip_trace_usage','email_campaigns','email_recipients','mail_campaigns',
    'mail_pieces','sms_campaigns','sms_recipients','public_leads',
    'stripe_webhook_events'
  ]) as t(name)
  join pg_namespace n on n.nspname = 'public'
  join pg_class c on c.relnamespace = n.oid and c.relname = t.name
  where c.relrowsecurity;
  if v_count <> 15 then
    raise exception 'expected RLS on 15 public tables, found %', v_count;
  end if;

  if not exists (
    select 1 from storage.buckets
    where id = 'drive-photos' and public = false
  ) then
    raise exception 'drive-photos bucket is missing or public';
  end if;

  -- Exactly the three 015 policies, no more: authenticated only, the
  -- expected command each, and every expression pinned to this bucket
  -- and the caller's own first folder. This is policy metadata only;
  -- actual object access is a Storage API/app test (see header).
  select count(*) into v_count
  from pg_policies
  where schemaname = 'storage' and tablename = 'objects'
    and policyname like 'drive-photos:%';
  if v_count <> 3 then
    raise exception
      'expected exactly 3 drive-photos policies, found %', v_count;
  end if;

  select count(*) into v_count
  from pg_policies p
  join (values
    ('drive-photos: users read own', 'SELECT'),
    ('drive-photos: users upload own', 'INSERT'),
    ('drive-photos: users delete own', 'DELETE')
  ) as expected(policyname, cmd)
    on expected.policyname = p.policyname and expected.cmd = p.cmd
  where p.schemaname = 'storage' and p.tablename = 'objects'
    and p.roles::text = '{authenticated}'
    and coalesce(p.qual, '') || coalesce(p.with_check, '')
          like '%drive-photos%'
    and coalesce(p.qual, '') || coalesce(p.with_check, '')
          like '%auth.uid%'
    and coalesce(p.qual, '') || coalesce(p.with_check, '')
          like '%foldername%';
  if v_count <> 3 then
    raise exception
      'drive-photos policies are not the exact authenticated own-folder set (%)',
      v_count;
  end if;

  -- 017: RLS is not a table grant. Spot-check the exact boundary that
  -- failed in fresh staging, plus the deliberately absent privileges.
  if not has_table_privilege('authenticated', 'public.leads', 'SELECT')
     or not has_table_privilege('authenticated', 'public.leads', 'INSERT')
     or not has_table_privilege('authenticated', 'public.leads', 'UPDATE')
     or not has_table_privilege('authenticated', 'public.leads', 'DELETE')
     or not has_table_privilege('authenticated', 'public.skip_trace_usage', 'SELECT')
     or not has_table_privilege('anon', 'public.public_leads', 'INSERT')
     or not has_table_privilege('service_role', 'public.skip_trace_usage', 'INSERT')
     or not has_table_privilege('service_role', 'public.stripe_webhook_events', 'INSERT')
  then
    raise exception '017 required table grant is missing';
  end if;
  if has_table_privilege('authenticated', 'public.buyers', 'UPDATE')
     or has_table_privilege('authenticated', 'public.skip_trace_usage', 'INSERT')
     or has_table_privilege('authenticated', 'public.skip_trace_usage', 'UPDATE')
     or has_table_privilege('authenticated', 'public.skip_trace_usage', 'DELETE')
     or has_table_privilege('authenticated', 'public.public_leads', 'SELECT')
     or has_table_privilege('authenticated', 'public.stripe_webhook_events', 'SELECT')
     or has_table_privilege('anon', 'public.leads', 'SELECT')
     or has_table_privilege('anon', 'public.public_leads', 'SELECT')
     or has_function_privilege('authenticated',
          'public.apply_sms_delivery_status(uuid,text,text,text)', 'EXECUTE')
     or has_function_privilege('authenticated',
          'public.unsubscribe_email_recipient(uuid)', 'EXECUTE')
  then
    raise exception '017 grant matrix is wider than intended';
  end if;

  insert into wholesaleos_staging_results values ('01_guard_and_metadata');
end;
$$;

-- ==================== 02 fake accounts and rows ====================
do $$
declare
  a constant uuid := '10000000-0000-4000-8000-00000000000a';
  b constant uuid := '10000000-0000-4000-8000-00000000000b';
  v_count int;
begin
  -- Repeatable, including after a rolled-back failure: clear only the
  -- fixed fake IDs/addresses first (cascades do most of it). No storage
  -- table is touched.
  delete from public.public_leads
   where id in ('2c000000-0000-4000-8000-000000000001',
                '2c000000-0000-4000-8000-000000000002');
  delete from auth.users
   where id in (a, b)
      or email in ('staging-a@example.invalid',
                   'staging-b@example.invalid');

  insert into auth.users
    (id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
     created_at, updated_at)
  values
    (a, 'authenticated', 'authenticated', 'staging-a@example.invalid',
     '{}'::jsonb, '{"full_name":"Staging Fake A"}'::jsonb, now(), now()),
    (b, 'authenticated', 'authenticated', 'staging-b@example.invalid',
     '{}'::jsonb, '{"full_name":"Staging Fake B"}'::jsonb, now(), now());

  select count(*) into v_count from public.profiles where id in (a, b);
  if v_count <> 2 then
    raise exception 'auth trigger did not create both fake profiles (%)', v_count;
  end if;

  -- Obviously fake secrets, so "cannot read secrets back" is a real test.
  update public.profiles set
    stripe_customer_id = 'cus_staging_fake',
    vapi_api_key = 'staging-fake-not-a-key',
    bland_api_key = 'staging-fake-not-a-key',
    batchdata_api_key = 'staging-fake-not-a-key',
    elevenlabs_api_key = 'staging-fake-not-a-key',
    twilio_auth_token = 'staging-fake-not-a-token',
    resend_api_key = 'staging-fake-not-a-key',
    lob_api_key = 'staging-fake-not-a-key'
  where id in (a, b);

  -- Same lead email for both tenants on purpose: unsubscribe must be
  -- scoped by tenant, never by address.
  insert into public.leads (id, user_id, address, email, photo_urls) values
    ('20000000-0000-4000-8000-00000000000a', a, '1 Staging Fake St',
     'shared@example.invalid', array[a::text || '/staging-fake.jpg']),
    ('20000000-0000-4000-8000-00000000000b', b, '2 Staging Fake St',
     'shared@example.invalid', array[b::text || '/staging-fake.jpg']);
  insert into public.buyers (id, user_id, name) values
    ('21000000-0000-4000-8000-00000000000a', a, 'Staging Fake Buyer A'),
    ('21000000-0000-4000-8000-00000000000b', b, 'Staging Fake Buyer B');
  insert into public.call_logs (id, user_id, lead_id) values
    ('22000000-0000-4000-8000-00000000000a', a,
     '20000000-0000-4000-8000-00000000000a'),
    ('22000000-0000-4000-8000-00000000000b', b,
     '20000000-0000-4000-8000-00000000000b');
  insert into public.campaigns (id, user_id, name) values
    ('23000000-0000-4000-8000-00000000000a', a, 'staging fake'),
    ('23000000-0000-4000-8000-00000000000b', b, 'staging fake');
  insert into public.campaign_contacts (id, campaign_id, lead_id) values
    ('24000000-0000-4000-8000-00000000000a',
     '23000000-0000-4000-8000-00000000000a',
     '20000000-0000-4000-8000-00000000000a'),
    ('24000000-0000-4000-8000-00000000000b',
     '23000000-0000-4000-8000-00000000000b',
     '20000000-0000-4000-8000-00000000000b');
  insert into public.skip_trace_usage (id, user_id, lead_id) values
    ('25000000-0000-4000-8000-00000000000a', a,
     '20000000-0000-4000-8000-00000000000a'),
    ('25000000-0000-4000-8000-00000000000b', b,
     '20000000-0000-4000-8000-00000000000b');
  insert into public.email_campaigns (id, user_id, name) values
    ('26000000-0000-4000-8000-00000000000a', a, 'staging fake'),
    ('26000000-0000-4000-8000-00000000000b', b, 'staging fake');
  insert into public.email_recipients (id, campaign_id, lead_id, email, status)
  values
    ('27000000-0000-4000-8000-00000000000a',
     '26000000-0000-4000-8000-00000000000a',
     '20000000-0000-4000-8000-00000000000a',
     'shared@example.invalid', 'sent'),
    ('27000000-0000-4000-8000-00000000000b',
     '26000000-0000-4000-8000-00000000000b',
     '20000000-0000-4000-8000-00000000000b',
     'shared@example.invalid', 'sent');
  insert into public.mail_campaigns (id, user_id, name) values
    ('28000000-0000-4000-8000-00000000000a', a, 'staging fake'),
    ('28000000-0000-4000-8000-00000000000b', b, 'staging fake');
  insert into public.mail_pieces (id, campaign_id, lead_id) values
    ('29000000-0000-4000-8000-00000000000a',
     '28000000-0000-4000-8000-00000000000a',
     '20000000-0000-4000-8000-00000000000a'),
    ('29000000-0000-4000-8000-00000000000b',
     '28000000-0000-4000-8000-00000000000b',
     '20000000-0000-4000-8000-00000000000b');
  insert into public.sms_campaigns (id, user_id, name) values
    ('2a000000-0000-4000-8000-00000000000a', a, 'staging fake'),
    ('2a000000-0000-4000-8000-00000000000b', b, 'staging fake');
  insert into public.sms_recipients
    (id, campaign_id, lead_id, status, twilio_sid) values
    ('2b000000-0000-4000-8000-00000000000a',
     '2a000000-0000-4000-8000-00000000000a',
     '20000000-0000-4000-8000-00000000000a', 'sent', 'SM-staging-fake-a'),
    ('2b000000-0000-4000-8000-00000000000b',
     '2a000000-0000-4000-8000-00000000000b',
     '20000000-0000-4000-8000-00000000000b', 'sent', 'SM-staging-fake-b');
  -- The photo_urls above are lead-row path metadata only. No Storage
  -- object is created by this SQL harness.

  insert into wholesaleos_staging_results values ('02_fake_accounts_and_rows');
end;
$$;

-- ==================== 03 User A cannot read User B ====================
do $$
declare
  a constant uuid := '10000000-0000-4000-8000-00000000000a';
  b constant uuid := '10000000-0000-4000-8000-00000000000b';
  r record;
  v_count int;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', a::text, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', a::text, true);
  execute 'set local role authenticated';

  for r in
    select * from (values
      ('profiles', b),
      ('leads', '20000000-0000-4000-8000-00000000000b'::uuid),
      ('buyers', '21000000-0000-4000-8000-00000000000b'::uuid),
      ('call_logs', '22000000-0000-4000-8000-00000000000b'::uuid),
      ('campaigns', '23000000-0000-4000-8000-00000000000b'::uuid),
      ('campaign_contacts', '24000000-0000-4000-8000-00000000000b'::uuid),
      ('skip_trace_usage', '25000000-0000-4000-8000-00000000000b'::uuid),
      ('email_campaigns', '26000000-0000-4000-8000-00000000000b'::uuid),
      ('email_recipients', '27000000-0000-4000-8000-00000000000b'::uuid),
      ('mail_campaigns', '28000000-0000-4000-8000-00000000000b'::uuid),
      ('mail_pieces', '29000000-0000-4000-8000-00000000000b'::uuid),
      ('sms_campaigns', '2a000000-0000-4000-8000-00000000000b'::uuid),
      ('sms_recipients', '2b000000-0000-4000-8000-00000000000b'::uuid)
    ) as t(tbl, id)
  loop
    execute format('select count(*) from public.%I where id = $1', r.tbl)
      into v_count using r.id;
    if v_count <> 0 then
      raise exception 'User A can read User B row in %', r.tbl;
    end if;
  end loop;

  -- Sanity: A still sees own lead, including photo metadata.
  select count(*) into v_count from public.leads
   where id = '20000000-0000-4000-8000-00000000000a'
     and photo_urls = array[a::text || '/staging-fake.jpg'];
  if v_count <> 1 then
    raise exception 'User A cannot read own lead/photo metadata';
  end if;

  -- Own-row write also proves the updated_at trigger still fires after
  -- 017 removed direct EXECUTE on trigger functions.
  update public.leads set notes = 'staging fake own update'
   where id = '20000000-0000-4000-8000-00000000000a';

  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  insert into wholesaleos_staging_results values ('03_user_a_cannot_read_b');
end;
$$;

-- ==================== 04 User A cannot update/delete B ====================
do $$
declare
  a constant uuid := '10000000-0000-4000-8000-00000000000a';
  b constant uuid := '10000000-0000-4000-8000-00000000000b';
  r record;
  v_rows int;
  v_refused boolean;
  v_stmt text;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', a::text, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', a::text, true);
  execute 'set local role authenticated';

  update public.profiles set full_name = 'hijacked' where id = b;
  get diagnostics v_rows = row_count;
  if v_rows <> 0 then
    raise exception 'User A updated User B profile';
  end if;

  for r in
    select * from (values
      ('leads', '20000000-0000-4000-8000-00000000000b'::uuid),
      ('call_logs', '22000000-0000-4000-8000-00000000000b'::uuid),
      ('campaigns', '23000000-0000-4000-8000-00000000000b'::uuid),
      ('campaign_contacts', '24000000-0000-4000-8000-00000000000b'::uuid),
      ('email_campaigns', '26000000-0000-4000-8000-00000000000b'::uuid),
      ('email_recipients', '27000000-0000-4000-8000-00000000000b'::uuid),
      ('mail_campaigns', '28000000-0000-4000-8000-00000000000b'::uuid),
      ('mail_pieces', '29000000-0000-4000-8000-00000000000b'::uuid),
      ('sms_campaigns', '2a000000-0000-4000-8000-00000000000b'::uuid),
      ('sms_recipients', '2b000000-0000-4000-8000-00000000000b'::uuid)
    ) as t(tbl, id)
  loop
    execute format('update public.%I set id = id where id = $1', r.tbl)
      using r.id;
    get diagnostics v_rows = row_count;
    if v_rows <> 0 then
      raise exception 'User A updated User B row in %', r.tbl;
    end if;
    execute format('delete from public.%I where id = $1', r.tbl) using r.id;
    get diagnostics v_rows = row_count;
    if v_rows <> 0 then
      raise exception 'User A deleted User B row in %', r.tbl;
    end if;
  end loop;

  -- 017 least privilege: buyers have no edit operation and usage is
  -- read-only to clients, so these are permission denied (42501), not
  -- RLS zero-row outcomes. Do not widen grants to make them zero-row.
  delete from public.buyers
   where id = '21000000-0000-4000-8000-00000000000b';
  get diagnostics v_rows = row_count;
  if v_rows <> 0 then
    raise exception 'User A deleted User B buyer';
  end if;
  foreach v_stmt in array array[
    'update public.buyers set name = name where id = ''21000000-0000-4000-8000-00000000000a''',
    'insert into public.skip_trace_usage (user_id) values (''10000000-0000-4000-8000-00000000000a'')',
    'update public.skip_trace_usage set cost_cents = 0 where id = ''25000000-0000-4000-8000-00000000000a''',
    'delete from public.skip_trace_usage where id = ''25000000-0000-4000-8000-00000000000a''',
    'select count(*) from public.public_leads',
    'select count(*) from public.stripe_webhook_events'
  ]
  loop
    v_refused := false;
    begin
      execute v_stmt;
    exception when insufficient_privilege then
      v_refused := true;
    end;
    if not v_refused then
      raise exception 'authenticated privilege should be denied: %', v_stmt;
    end if;
  end loop;

  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  insert into wholesaleos_staging_results
    values ('04_user_a_cannot_update_or_delete_b');
end;
$$;

-- ==================== 05 cross-tenant lead links refused ====================
do $$
declare
  a constant uuid := '10000000-0000-4000-8000-00000000000a';
  a_lead constant uuid := '20000000-0000-4000-8000-00000000000a';
  b_lead constant uuid := '20000000-0000-4000-8000-00000000000b';
  r record;
  v_refused boolean;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', a::text, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', a::text, true);
  execute 'set local role authenticated';

  -- A's own campaign in each channel, B's lead. The tenant trigger raises
  -- P0001 and/or RLS WITH CHECK raises 42501; either refusal is a pass,
  -- a successful insert is a failure.
  for r in
    select * from (values
      ('campaign_contacts', '23000000-0000-4000-8000-00000000000a'::uuid),
      ('email_recipients', '26000000-0000-4000-8000-00000000000a'::uuid),
      ('mail_pieces', '28000000-0000-4000-8000-00000000000a'::uuid),
      ('sms_recipients', '2a000000-0000-4000-8000-00000000000a'::uuid)
    ) as t(tbl, campaign_id)
  loop
    v_refused := false;
    begin
      execute format(
        'insert into public.%I (campaign_id, lead_id) values ($1, $2)',
        r.tbl) using r.campaign_id, b_lead;
    exception when insufficient_privilege or raise_exception then
      v_refused := true;
    end;
    if not v_refused then
      raise exception 'cross-tenant lead_id accepted in %', r.tbl;
    end if;
  end loop;

  -- Migration 016, client path: A cannot link B's lead from A's call log,
  -- but ordinary own-lead and no-lead call logs still work.
  v_refused := false;
  begin
    insert into public.call_logs (user_id, lead_id) values (a, b_lead);
  exception when insufficient_privilege or raise_exception then
    v_refused := true;
  end;
  if not v_refused then
    raise exception 'cross-tenant lead_id accepted in call_logs for client';
  end if;
  insert into public.call_logs (id, user_id, lead_id) values
    ('22000000-0000-4000-8000-0000000000a1', a, a_lead),
    ('22000000-0000-4000-8000-0000000000a2', a, null);

  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);

  -- Server path (SQL Editor role stands in for service role, which bypasses
  -- RLS): the 016 triggers themselves must refuse cross-tenant inserts and
  -- updates in both tables. This matters most for skip_trace_usage, whose
  -- client writes were already refused by 005.
  for r in
    select * from (values ('call_logs'), ('skip_trace_usage')) as t(tbl)
  loop
    v_refused := false;
    begin
      execute format(
        'insert into public.%I (user_id, lead_id) values ($1, $2)', r.tbl)
        using a, b_lead;
    exception when raise_exception then
      v_refused := true;
    end;
    if not v_refused then
      raise exception
        'cross-tenant lead_id accepted in % for server writer', r.tbl;
    end if;
  end loop;

  v_refused := false;
  begin
    update public.call_logs set lead_id = b_lead
     where id = '22000000-0000-4000-8000-0000000000a1';
  exception when raise_exception then
    v_refused := true;
  end;
  if not v_refused then
    raise exception 'call_logs update to cross-tenant lead accepted';
  end if;
  v_refused := false;
  begin
    update public.skip_trace_usage set lead_id = b_lead
     where id = '25000000-0000-4000-8000-00000000000a';
  exception when raise_exception then
    v_refused := true;
  end;
  if not v_refused then
    raise exception 'skip_trace_usage update to cross-tenant lead accepted';
  end if;

  -- Legitimate server-written usage: own lead, and no lead after a lead is
  -- removed, both remain valid.
  insert into public.skip_trace_usage (id, user_id, lead_id) values
    ('25000000-0000-4000-8000-0000000000a1', a, a_lead),
    ('25000000-0000-4000-8000-0000000000a2', a, null);

  insert into wholesaleos_staging_results
    values ('05_cross_tenant_lead_links_refused');
end;
$$;

-- ==================== 06 profile protections ====================
do $$
declare
  a constant uuid := '10000000-0000-4000-8000-00000000000a';
  v_col text;
  v_rows int;
  v_refused boolean;
  v_dummy text;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', a::text, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', a::text, true);
  execute 'set local role authenticated';

  update public.profiles set full_name = 'Staging Fake A Renamed'
   where id = a;
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'User A cannot update own full_name';
  end if;

  foreach v_col in array array[
    'subscription_status','email','stripe_customer_id','vapi_api_key',
    'bland_api_key','batchdata_api_key','elevenlabs_api_key',
    'twilio_auth_token','resend_api_key','lob_api_key'
  ]
  loop
    v_refused := false;
    begin
      execute format('update public.profiles set %I = $1 where id = $2', v_col)
        using 'staging-hijack-attempt', a;
    exception when insufficient_privilege or raise_exception then
      v_refused := true;
    end;
    if not v_refused then
      raise exception 'User A changed protected profile column %', v_col;
    end if;
  end loop;

  foreach v_col in array array[
    'stripe_customer_id','vapi_api_key','bland_api_key','batchdata_api_key',
    'elevenlabs_api_key','twilio_auth_token','resend_api_key','lob_api_key'
  ]
  loop
    v_refused := false;
    begin
      execute format('select %I from public.profiles where id = $1', v_col)
        into v_dummy using a;
    exception when insufficient_privilege then
      v_refused := true;
    end;
    if not v_refused then
      raise exception 'User A can read secret profile column %', v_col;
    end if;
  end loop;

  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  insert into wholesaleos_staging_results values ('06_profile_protections');
end;
$$;

-- ==================== 07 anon: public lead submit only ====================
do $$
declare
  v_count int;
  v_rows int;
  v_refused boolean;
begin
  perform set_config('request.jwt.claims',
    json_build_object('role', 'anon')::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  execute 'set local role anon';

  insert into public.public_leads
    (id, owner_name, email, address, status)
  values
    ('2c000000-0000-4000-8000-000000000001', 'Staging Fake Seller',
     'seller@example.invalid', '3 Staging Fake St', 'new');

  -- A status other than 'new' must be refused by the insert policy.
  v_refused := false;
  begin
    insert into public.public_leads (id, status)
    values ('2c000000-0000-4000-8000-000000000002', 'approved');
  exception when insufficient_privilege then
    v_refused := true;
  end;
  if not v_refused then
    raise exception 'anon inserted a public lead with a non-new status';
  end if;

  -- Cannot read: permission denied or zero rows are both safe outcomes.
  begin
    select count(*) into v_count from public.public_leads;
  exception when insufficient_privilege then
    v_count := 0;
  end;
  if v_count <> 0 then
    raise exception 'anon can read public_leads';
  end if;
  begin
    select count(*) into v_count from public.leads;
  exception when insufficient_privilege then
    v_count := 0;
  end;
  if v_count <> 0 then
    raise exception 'anon can read leads';
  end if;
  begin
    select count(*) into v_count from public.stripe_webhook_events;
  exception when insufficient_privilege then
    v_count := 0;
  end;
  if v_count <> 0 then
    raise exception 'anon can read stripe_webhook_events';
  end if;

  begin
    update public.public_leads set status = 'approved'
     where id = '2c000000-0000-4000-8000-000000000001';
    get diagnostics v_rows = row_count;
  exception when insufficient_privilege then
    v_rows := 0;
  end;
  if v_rows <> 0 then
    raise exception 'anon updated a public lead';
  end if;
  begin
    delete from public.public_leads
     where id = '2c000000-0000-4000-8000-000000000001';
    get diagnostics v_rows = row_count;
  exception when insufficient_privilege then
    v_rows := 0;
  end;
  if v_rows <> 0 then
    raise exception 'anon deleted a public lead';
  end if;

  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  insert into wholesaleos_staging_results
    values ('07_anon_public_lead_submit_only');
end;
$$;

-- ==================== 08 unsubscribe tenant scope ====================
do $$
declare
  v_flag boolean;
  v_status text;
begin
  perform set_config('request.jwt.claims',
    json_build_object('role', 'anon')::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  execute 'set local role anon';
  -- Public capability link for A's recipient, plus an unknown UUID.
  perform public.unsubscribe_email_recipient(
    '27000000-0000-4000-8000-00000000000a');
  perform public.unsubscribe_email_recipient(
    '2d000000-0000-4000-8000-000000000099');
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);

  select email_unsubscribed into v_flag from public.leads
   where id = '20000000-0000-4000-8000-00000000000a';
  if v_flag is distinct from true then
    raise exception 'unsubscribe did not opt out the owning tenant lead';
  end if;
  select email_unsubscribed into v_flag from public.leads
   where id = '20000000-0000-4000-8000-00000000000b';
  if v_flag is distinct from false then
    raise exception 'unsubscribe touched the other tenant lead';
  end if;
  select status into v_status from public.email_recipients
   where id = '27000000-0000-4000-8000-00000000000b';
  if v_status <> 'sent' then
    raise exception 'unsubscribe touched the other tenant recipient';
  end if;

  insert into wholesaleos_staging_results
    values ('08_unsubscribe_tenant_scope');
end;
$$;

-- ==================== 09 SMS idempotency and scope ====================
do $$
declare
  a constant uuid := '10000000-0000-4000-8000-00000000000a';
  b constant uuid := '10000000-0000-4000-8000-00000000000b';
  v_refused boolean;
  v_count int;
  v_status text;
begin
  -- Clients must not call the service-role-only counter functions.
  perform set_config('request.jwt.claims',
    json_build_object('sub', a::text, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', a::text, true);
  execute 'set local role authenticated';
  v_refused := false;
  begin
    perform public.apply_sms_delivery_status(
      a, 'SM-staging-fake-a', 'delivered', null);
  exception when insufficient_privilege then
    v_refused := true;
  end;
  if not v_refused then
    raise exception 'authenticated client can call apply_sms_delivery_status';
  end if;
  v_refused := false;
  begin
    perform public.increment_sms_delivered(
      '2a000000-0000-4000-8000-00000000000a');
  exception when insufficient_privilege then
    v_refused := true;
  end;
  if not v_refused then
    raise exception 'authenticated client can call increment_sms_delivered';
  end if;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);

  -- Server-side behaviour (SQL Editor role stands in for service role;
  -- the real Twilio signature check is an app-level test, not this one).
  if public.apply_sms_delivery_status(
       b, 'SM-staging-fake-a', 'delivered', null) then
    raise exception 'SMS status applied for the wrong tenant';
  end if;
  if not public.apply_sms_delivery_status(
       a, 'SM-staging-fake-a', 'delivered', null) then
    raise exception 'first SMS delivered callback did not apply';
  end if;
  if public.apply_sms_delivery_status(
       a, 'SM-staging-fake-a', 'delivered', null) then
    raise exception 'duplicate SMS delivered callback applied twice';
  end if;
  if public.apply_sms_delivery_status(
       a, 'SM-staging-fake-a', 'failed', 'staging fake') then
    raise exception 'delivered SMS regressed to failed';
  end if;
  select delivered_count into v_count from public.sms_campaigns
   where id = '2a000000-0000-4000-8000-00000000000a';
  if v_count <> 1 then
    raise exception 'SMS delivered_count is %, expected 1', v_count;
  end if;
  select delivered_count into v_count from public.sms_campaigns
   where id = '2a000000-0000-4000-8000-00000000000b';
  if v_count <> 0 then
    raise exception 'other tenant SMS counter moved';
  end if;
  select status into v_status from public.sms_recipients
   where id = '2b000000-0000-4000-8000-00000000000b';
  if v_status <> 'sent' then
    raise exception 'other tenant SMS recipient changed';
  end if;

  insert into wholesaleos_staging_results
    values ('09_sms_idempotency_and_scope');
end;
$$;

-- ============ 10 delete cascades and cleanup ============
-- 018 regression: staging cleanup originally failed here with P0001
-- "campaign not found" while deleting fake auth.users, because 015
-- demanded the campaign during a lead ON DELETE SET NULL update even
-- when that campaign had already cascade-deleted. Prove each deletion
-- shape explicitly, and that the narrow 018 skip refused nothing less.
do $$
declare
  a constant uuid := '10000000-0000-4000-8000-00000000000a';
  b constant uuid := '10000000-0000-4000-8000-00000000000b';
  a_lead constant uuid := '20000000-0000-4000-8000-00000000000a';
  b_lead constant uuid := '20000000-0000-4000-8000-00000000000b';
  v_count int;
  v_refused boolean;
begin
  -- Server writer: the 018 skip is same-campaign lead-nulling only.
  -- A null-lead insert into a missing campaign, a move to a missing
  -- campaign with the lead nulled, and a move of B's linked contact
  -- into A's campaign must all still be refused by the trigger.
  v_refused := false;
  begin
    insert into public.campaign_contacts (campaign_id, lead_id)
    values ('2d000000-0000-4000-8000-000000000099', null);
  exception when raise_exception then
    v_refused := true;
  end;
  if not v_refused then
    raise exception 'null-lead insert into a missing campaign accepted';
  end if;
  v_refused := false;
  begin
    update public.campaign_contacts
       set campaign_id = '2d000000-0000-4000-8000-000000000099',
           lead_id = null
     where id = '24000000-0000-4000-8000-00000000000b';
  exception when raise_exception then
    v_refused := true;
  end;
  if not v_refused then
    raise exception 'move to a missing campaign with null lead accepted';
  end if;
  v_refused := false;
  begin
    update public.campaign_contacts
       set campaign_id = '23000000-0000-4000-8000-00000000000a'
     where id = '24000000-0000-4000-8000-00000000000b';
  exception when raise_exception then
    v_refused := true;
  end;
  if not v_refused then
    raise exception 'cross-tenant campaign move of a linked contact accepted';
  end if;

  -- Lead deletion: link A's call log to A's dialer campaign first, then
  -- delete A's lead. Every child/history row survives with lead_id null.
  update public.call_logs
     set campaign_id = '23000000-0000-4000-8000-00000000000a'
   where id = '22000000-0000-4000-8000-00000000000a';
  delete from public.leads where id = a_lead;
  select
    (select count(*) from public.campaign_contacts
      where id = '24000000-0000-4000-8000-00000000000a' and lead_id is null)
    + (select count(*) from public.email_recipients
        where id = '27000000-0000-4000-8000-00000000000a' and lead_id is null)
    + (select count(*) from public.mail_pieces
        where id = '29000000-0000-4000-8000-00000000000a' and lead_id is null)
    + (select count(*) from public.sms_recipients
        where id = '2b000000-0000-4000-8000-00000000000a' and lead_id is null)
    + (select count(*) from public.call_logs
        where user_id = a and lead_id is null)
    + (select count(*) from public.skip_trace_usage
        where user_id = a and lead_id is null)
  into v_count;
  if v_count <> 10 then
    raise exception
      'lead deletion did not keep and unlink all A rows (expected 10, got %)',
      v_count;
  end if;

  -- Campaign deletion in all four channels cascades to the children;
  -- the call log survives with its campaign link nulled.
  delete from public.campaigns
   where id = '23000000-0000-4000-8000-00000000000a';
  delete from public.email_campaigns
   where id = '26000000-0000-4000-8000-00000000000a';
  delete from public.mail_campaigns
   where id = '28000000-0000-4000-8000-00000000000a';
  delete from public.sms_campaigns
   where id = '2a000000-0000-4000-8000-00000000000a';
  select
    (select count(*) from public.campaign_contacts
      where id = '24000000-0000-4000-8000-00000000000a')
    + (select count(*) from public.email_recipients
        where id = '27000000-0000-4000-8000-00000000000a')
    + (select count(*) from public.mail_pieces
        where id = '29000000-0000-4000-8000-00000000000a')
    + (select count(*) from public.sms_recipients
        where id = '2b000000-0000-4000-8000-00000000000a')
  into v_count;
  if v_count <> 0 then
    raise exception 'campaign deletion left A child rows (%)', v_count;
  end if;
  select count(*) into v_count from public.call_logs
   where id = '22000000-0000-4000-8000-00000000000a'
     and campaign_id is null;
  if v_count <> 1 then
    raise exception 'campaign deletion did not unlink the surviving call log';
  end if;

  -- B is still fully linked, so the user deletion below really exercises
  -- the 018 cascade order (lead SET NULL versus campaign cascade), not
  -- an already-empty account.
  select
    (select count(*) from public.campaign_contacts where lead_id = b_lead)
    + (select count(*) from public.email_recipients where lead_id = b_lead)
    + (select count(*) from public.mail_pieces where lead_id = b_lead)
    + (select count(*) from public.sms_recipients where lead_id = b_lead)
    + (select count(*) from public.call_logs where lead_id = b_lead)
    + (select count(*) from public.skip_trace_usage where lead_id = b_lead)
  into v_count;
  if v_count <> 6 then
    raise exception 'B rows not fully linked before user deletion (%)', v_count;
  end if;

  delete from public.public_leads
   where id in ('2c000000-0000-4000-8000-000000000001',
                '2c000000-0000-4000-8000-000000000002');
  delete from auth.users
   where id in (a, b)
      or email in ('staging-a@example.invalid',
                   'staging-b@example.invalid');

  -- Database rows only, children included by fixed ID. This harness
  -- created no Storage object, so there is no storage cleanup to claim.
  select
    (select count(*) from auth.users where id in (a, b))
    + (select count(*) from public.profiles where id in (a, b))
    + (select count(*) from public.leads where user_id in (a, b))
    + (select count(*) from public.buyers where user_id in (a, b))
    + (select count(*) from public.call_logs where user_id in (a, b))
    + (select count(*) from public.campaigns where user_id in (a, b))
    + (select count(*) from public.skip_trace_usage where user_id in (a, b))
    + (select count(*) from public.email_campaigns where user_id in (a, b))
    + (select count(*) from public.mail_campaigns where user_id in (a, b))
    + (select count(*) from public.sms_campaigns where user_id in (a, b))
    + (select count(*) from public.campaign_contacts
        where id in ('24000000-0000-4000-8000-00000000000a',
                     '24000000-0000-4000-8000-00000000000b'))
    + (select count(*) from public.email_recipients
        where id in ('27000000-0000-4000-8000-00000000000a',
                     '27000000-0000-4000-8000-00000000000b'))
    + (select count(*) from public.mail_pieces
        where id in ('29000000-0000-4000-8000-00000000000a',
                     '29000000-0000-4000-8000-00000000000b'))
    + (select count(*) from public.sms_recipients
        where id in ('2b000000-0000-4000-8000-00000000000a',
                     '2b000000-0000-4000-8000-00000000000b'))
    + (select count(*) from public.public_leads
        where id in ('2c000000-0000-4000-8000-000000000001',
                     '2c000000-0000-4000-8000-000000000002'))
  into v_count;
  if v_count <> 0 then
    raise exception 'fake staging rows remain after cleanup (%)', v_count;
  end if;

  insert into wholesaleos_staging_results
    values ('10_delete_cascades_and_cleanup');
end;
$$;

commit;

-- Markers were inserted inside the transaction, so a rolled-back run can
-- never report PASS here.
select
  case when count(*) = 10
    then 'PASS: wholesaleOS staging database security tests'
    else 'FAIL: wholesaleOS staging database security tests'
  end as result,
  count(*) as sections_passed,
  10 as sections_expected,
  string_agg(section, ', ' order by section) as sections
from wholesaleos_staging_results;

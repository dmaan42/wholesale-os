# wholesaleOS staging database security tests

`staging_security_tests.sql` is a staging-only, fake-data test harness for
migrations 001-015. It refuses to run unless an explicit staging guard is
set, runs in one transaction, deletes its fake users/rows before commit,
and can be re-run.

## Run it

1. Open the **staging** Supabase project and confirm the dashboard URL ref
   is `vmenmsgoesfshudbdsxx`. Never run this in production
   (`awwtlkreomchzwtqcdys`). Postgres cannot see the Supabase project ref,
   so the guard is an operator assertion and this dashboard check matters.
2. In one SQL Editor query, put this exact line first, then the whole SQL
   file, and run once:

   ```sql
   select set_config('wholesaleos.staging_guard',
                     'vmenmsgoesfshudbdsxx', false);
   ```

3. Expected final row:

   - `result`: `PASS: wholesaleOS staging database security tests`
   - `sections_passed`: `11`
   - `sections_expected`: `11`

Any assertion failure raises an error and rolls the transaction back, so a
failed run cannot report PASS and leaves no fake rows behind.

## What it covers

- RLS enabled on all 15 public tables; `drive-photos` private with three
  authenticated own-folder policies.
- Two fake accounts: User A cannot read, update, or delete User B's profile,
  leads (including photo metadata), buyers, call logs, dialer/email/mail/SMS
  campaigns or recipients/contacts, or skip-trace usage.
- Cross-tenant `lead_id` links refused in campaign contacts and
  email/mail/SMS recipients.
- Profile protections: own name editable; subscription, email, Stripe ID,
  and provider secrets not changeable by the client; secret columns not
  readable back.
- Anon can submit a `new` public lead and nothing else: no read, update,
  delete, non-`new` status, leads, or Stripe events.
- Public unsubscribe is tenant-scoped even when both tenants share a lead
  email; unknown UUID is a no-op.
- SMS delivery function is client-refused, tenant-scoped, idempotent on
  duplicate delivered callbacks, and delivered never regresses.
- Storage object metadata isolation for authenticated and anon roles.
- Cleanup verified.

## What it does not prove

SQL role simulation is not real Supabase Auth signup/login or JWT issuance,
PostgREST/API-route behaviour, signed-URL minting or expiry, Stripe test
mode, Twilio signature verification, Resend/Lob/BatchData, Vercel env
wiring, feature flags, consent/DNC dispatch gates in app code, or anything
about production. Those remain separate app-level staging tests before
merge. Provider keys also remain plaintext at rest; this harness only
proves clients cannot read or change them directly.

Known gap intentionally not asserted here: migration 015 tenant-triggers
recipient/contact `lead_id`s, but `call_logs.lead_id` and
`skip_trace_usage.lead_id` have no equivalent cross-tenant trigger. A
client who already knows another tenant's lead UUID could link it from
their own call log (they still cannot read that lead). Fix in a forward
migration, then add the assertion here.

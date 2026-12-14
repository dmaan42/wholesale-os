# wholesaleOS staging database security tests

`staging_security_tests.sql` is a staging-only, fake-data test harness for
migrations 001-018. It refuses to run unless an explicit staging guard is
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

3. If the SQL Editor warns that the temp results table has no RLS, choose
   **Run without RLS**. It is a session-private `pg_temp` table, not a
   public/API table; do not let the editor rewrite the file.
4. Expected final row:

   - `result`: `PASS: wholesaleOS staging database security tests`
   - `sections_passed`: `10`
   - `sections_expected`: `10`

Any assertion failure raises an error and rolls the transaction back, so a
failed run cannot report PASS. A re-run first clears only its fixed fake
IDs/addresses, so it is safe after a rolled-back failure.

Storage is metadata-only in this SQL harness. Real staging on 2026-12-14
refused a direct deletion in `storage.objects` with 42501 ("Direct deletion
from storage tables is not allowed. Use Storage API instead."). The harness
does not bypass that protection and never writes to `storage.objects`, so it
cannot leave orphan fake objects.

## What it covers

- 017 explicit grants spot-checked (RLS alone is not a table privilege);
  RLS enabled on all 15 public tables; `drive-photos` private with three
  authenticated own-folder policies.
- Two fake accounts: User A cannot read, update, or delete User B's profile,
  leads (including photo metadata), buyers, call logs, dialer/email/mail/SMS
  campaigns or recipients/contacts, or skip-trace usage. Buyer edits and
  client usage writes are permission-denied by design, not RLS zero-row
  results, because the app never performs them.
- Cross-tenant `lead_id` links refused in campaign contacts,
  email/mail/SMS recipients, call logs, and skip-trace usage. The last two
  are also tested as a server writer (inserts and updates), with legitimate
  own-lead and no-lead rows accepted.
- Profile protections: own name editable; subscription, email, Stripe ID,
  and provider secrets not changeable by the client; secret columns not
  readable back.
- Anon can submit a `new` public lead and nothing else: no read, update,
  delete, non-`new` status, leads, or Stripe events.
- Public unsubscribe is tenant-scoped even when both tenants share a lead
  email; unknown UUID is a no-op.
- SMS delivery function is client-refused, tenant-scoped, idempotent on
  duplicate delivered callbacks, and delivered never regresses.
- Drive-photo metadata: private bucket and exactly the three authenticated
  own-folder policies (read/upload/delete). No Storage object is created.
- 018 delete cascades: deleting a lead keeps and unlinks its contacts,
  recipients, call logs, and skip-trace usage; deleting a campaign in
  each channel cascades to its children and unlinks the call log; a
  fully linked account then deletes cleanly through `auth.users`.
  Missing-campaign inserts/moves and a cross-tenant campaign move stay
  refused. Database-row cleanup verified; no storage cleanup is claimed.

## What it does not prove

SQL role simulation is not real Supabase Auth signup/login or JWT issuance,
PostgREST/API-route behaviour, actual Storage object upload/read/delete
isolation, signed-URL minting or expiry, Stripe test
mode, Twilio signature verification, Resend/Lob/BatchData, Vercel env
wiring, feature flags, consent/DNC dispatch gates in app code, or anything
about production. Those remain separate app-level staging tests before
merge. Storage object isolation and signed URLs specifically need the real
Storage API/app with two signed-in fake accounts, including API cleanup of
any fake object. Provider keys also remain plaintext at rest; this harness
only proves clients cannot read or change them directly.

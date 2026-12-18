import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/** Server-only service-role client. Never import from client components. */
export function getServiceSupabase(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Server is not configured yet.");
  return createClient(url, key, { auth: { persistSession: false } });
}

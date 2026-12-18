import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

// NOTE: credentials come from environment variables — never hardcode keys.
// Best-effort in-memory throttle (per serverless instance); honeypot is
// the primary bot check. A durable edge/KV limit is a launch follow-up.
const hits=new Map<string,number[]>();
function rateLimited(req:Request){const ip=(req.headers.get("x-forwarded-for")||"unknown").split(",")[0].trim();const now=Date.now();const recent=(hits.get(ip)||[]).filter(t=>now-t<600000);if(recent.length>=5)return true;recent.push(now);hits.set(ip,recent);return false;}
const clean=(v:any,n=300)=>String(v||"").trim().slice(0,n);
// Required in Vercel / .env.local: NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY
export async function POST(req: Request) {
  try {
    if (rateLimited(req)) return NextResponse.json({error:"Too many submissions. Please wait and try again."},{status:429});
    const body = await req.json();
    if (body.website) return NextResponse.json({ok:true}); // honeypot: silently drop bots

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!supabaseUrl || !supabaseAnonKey) {
      return NextResponse.json(
        { error: "Supabase is not configured" },
        { status: 500 }
      );
    }
    const supabase = createClient(supabaseUrl, supabaseAnonKey);

    const { error } = await supabase.from("public_leads").insert({
      id: crypto.randomUUID(),
      owner_name: clean(body.owner_name),
      phone: clean(body.phone),
      email: clean(body.email),
      address: clean(body.address),
      city: clean(body.city),
      state: clean(body.state),
      zip: clean(body.zip),
      motivation: clean(body.motivation),
      notes: clean(body.notes,2000),
      status: "new",
    });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Unknown error" },
      { status: 500 }
    );
  }
}

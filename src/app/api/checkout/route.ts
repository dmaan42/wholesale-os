import Stripe from "stripe";
import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { getServiceSupabase } from "@/lib/server-supabase";

export const runtime = "nodejs";

// Checkout is always tied to the signed-in account, so paying can never
// activate somebody else (or nobody) because an email was typed differently.
export async function POST(req: Request) {
  try {
    const { user } = await requireApiUser(req);
    const key = process.env.STRIPE_SECRET_KEY;
    const price = process.env.STRIPE_PRICE_ID;
    if (!key || !price) throw new Error("Billing isn't set up yet.");
    const stripe = new Stripe(key);
    const { data: profile } = await getServiceSupabase()
      .from("profiles").select("stripe_customer_id").eq("id", user.id).single();
    const customer = (profile as any)?.stripe_customer_id || undefined;
    // No fallback domain: sending a paying customer to some other
    // deployment would be worse than billing simply not being ready.
    const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "").trim().replace(/\/$/, "");
    let parsedAppUrl: URL;
    try {
      parsedAppUrl = new URL(appUrl);
    } catch {
      throw new Error("Billing isn't set up yet.");
    }
    if (
      parsedAppUrl.protocol !== "https:" &&
      !(parsedAppUrl.protocol === "http:" && parsedAppUrl.hostname === "localhost")
    ) {
      throw new Error("Billing isn't set up yet.");
    }
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      line_items: [{ price, quantity: 1 }],
      client_reference_id: user.id,
      metadata: { supabase_user_id: user.id },
      subscription_data: { metadata: { supabase_user_id: user.id } },
      ...(customer ? { customer } : { customer_email: user.email }),
      success_url: `${appUrl}/dashboard?paid=1`,
      cancel_url: `${appUrl}/settings`,
    });
    return NextResponse.json({ url: session.url });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.status === 401 ? "Please sign in first." : "Unable to create checkout session" },
      { status: error?.status || 500 }
    );
  }
}

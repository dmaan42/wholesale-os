import Stripe from "stripe";
import { NextResponse } from "next/server";
import { getServiceSupabase } from "@/lib/server-supabase";

export const runtime = "nodejs";

// Stripe is the only writer of billing state. Events are signature-checked,
// tied to the Supabase user ID put on checkout (never matched by a typed
// email), and recorded so a redelivery does nothing twice.
export async function POST(req: Request) {
  const key = process.env.STRIPE_SECRET_KEY;
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const sig = req.headers.get("stripe-signature");
  if (!key || !webhookSecret || !sig) {
    return NextResponse.json({ error: "Webhook not configured" }, { status: 500 });
  }
  const stripe = new Stripe(key);
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(await req.text(), sig, webhookSecret);
  } catch (err: any) {
    return NextResponse.json({ error: `Webhook error: ${err.message}` }, { status: 400 });
  }

  const supabase = getServiceSupabase();
  const { data: seen } = await supabase
    .from("stripe_webhook_events").select("id").eq("id", event.id).maybeSingle();
  if (seen) return NextResponse.json({ received: true, duplicate: true });

  try {
    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;
      const userId = session.metadata?.supabase_user_id || session.client_reference_id;
      if (userId && session.mode === "subscription") {
        // Trust Stripe's subscription state, not the mere completion.
        let status = "incomplete";
        if (typeof session.subscription === "string") {
          status = (await stripe.subscriptions.retrieve(session.subscription)).status;
        } else if (session.payment_status === "paid" ||
                   session.payment_status === "no_payment_required") {
          status = "active";
        }
        const { error } = await supabase.from("profiles").update({
          stripe_customer_id: typeof session.customer === "string" ? session.customer : null,
          subscription_status: status,
        }).eq("id", userId);
        if (error) throw error;
      }
    } else if (event.type === "customer.subscription.deleted" ||
               event.type === "customer.subscription.updated") {
      const sub = event.data.object as Stripe.Subscription;
      const status = event.type.endsWith("deleted") ? "canceled" : sub.status;
      const userId = sub.metadata?.supabase_user_id;
      const query = supabase.from("profiles").update({ subscription_status: status });
      const { error } = userId
        ? await query.eq("id", userId)
        : await query.eq("stripe_customer_id", sub.customer as string);
      if (error) throw error;
    }
    // Record after success; updates above are idempotent if this races.
    await supabase.from("stripe_webhook_events")
      .upsert({ id: event.id, type: event.type }, { onConflict: "id", ignoreDuplicates: true });
  } catch (err) {
    console.error("stripe-webhook handler error:", err);
    return NextResponse.json({ error: "Handler failed" }, { status: 500 });
  }
  return NextResponse.json({ received: true });
}

/**
 * Ready-to-use direct mail templates for wholesalers.
 * Kept simple and compliant — no deceptive "official notice" styling,
 * no fake urgency, plain cash-offer language.
 */

export interface MailTemplate {
  id: string;
  name: string;
  type: "postcard" | "letter";
  frontHtml?: string;
  backHtml?: string;
  letterHtml?: string;
}

const POSTCARD_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  .card { width: 6in; height: 4in; font-family: Arial, Helvetica, sans-serif; }
  .front { background: #0f766e; color: #ffffff; padding: 0.5in; text-align: center; }
  .front h1 { font-size: 38pt; line-height: 1.1; margin-bottom: 12pt; }
  .front p { font-size: 14pt; }
  .back { background: #ffffff; color: #1e293b; padding: 0.4in 0.5in; font-size: 11pt; line-height: 1.5; }
  .back h2 { font-size: 16pt; margin-bottom: 8pt; color: #0f766e; }
  .back .cta { margin-top: 12pt; font-weight: bold; }
`;

export const MAIL_TEMPLATES: MailTemplate[] = [
  {
    id: "cash-offer-postcard",
    name: "We Buy Houses — Cash Offer",
    type: "postcard",
    frontHtml: `<html><head><style>${POSTCARD_CSS}</style></head><body>
<div class="card front">
  <h1>WE BUY HOUSES<br>FOR CASH</h1>
  <p>Any condition. No repairs. No fees. Close in days, not months.</p>
</div></body></html>`,
    backHtml: `<html><head><style>${POSTCARD_CSS}</style></head><body>
<div class="card back">
  <h2>Hi {{owner_name}},</h2>
  <p>I'm interested in buying your property at <strong>{{address}}</strong> in {{city}}.</p>
  <p>I buy houses in any condition — no need to clean, repair, or even empty it out. I pay cash and can close on your timeline.</p>
  <p>If you've ever thought about selling, I'd love to make you a fair, no-obligation cash offer.</p>
  <p class="cta">Call or text me anytime — let's talk.</p>
  <p>{{owner_name}} — this offer is only for the property above.</p>
</div></body></html>`,
  },
  {
    id: "tired-landlord-postcard",
    name: "Tired Landlord",
    type: "postcard",
    frontHtml: `<html><head><style>${POSTCARD_CSS}</style></head><body>
<div class="card front">
  <h1>TIRED OF BEING<br>A LANDLORD?</h1>
  <p>Sell your rental as-is. Tenants, repairs, headaches — I'll take it all.</p>
</div></body></html>`,
    backHtml: `<html><head><style>${POSTCARD_CSS}</style></head><body>
<div class="card back">
  <h2>Hi {{owner_name}},</h2>
  <p>Owning a rental at <strong>{{address}}</strong> shouldn't feel like a second job.</p>
  <p>I buy rental properties in {{city}} exactly as they are — with tenants in place, deferred maintenance and all. Cash offer, fast close, no commissions.</p>
  <p>If you're ready to be done with late-night repair calls, let's talk.</p>
  <p class="cta">One call is all it takes for a no-obligation offer.</p>
</div></body></html>`,
  },
  {
    id: "probate-inherited-letter",
    name: "Inherited Property Letter",
    type: "letter",
    letterHtml: `<html><head><style>
  body { font-family: Georgia, serif; font-size: 12pt; line-height: 1.6; color: #1e293b; padding: 0.75in; }
  h2 { font-size: 16pt; margin-bottom: 12pt; }
  p { margin-bottom: 10pt; }
  .sig { margin-top: 24pt; }
</style></head><body>
<h2>A personal note about {{address}}</h2>
<p>Dear {{owner_name}},</p>
<p>I hope this letter finds you well. I'm writing because I'm interested in purchasing the property at <strong>{{address}}</strong> in {{city}}.</p>
<p>I understand that inherited properties often come at a difficult time, and managing a house you didn't plan on owning can be overwhelming — especially from a distance. I work with families in exactly this situation.</p>
<p>Here's what I can offer:</p>
<p>• A fair cash offer with no obligation<br>
• Purchase completely as-is — no cleanout or repairs needed<br>
• Close on your timeline, even if there are title or probate matters to work through<br>
• No agent commissions or hidden fees</p>
<p>If selling is something you'd consider — now or down the road — I'd be grateful for a conversation. There's no pressure and no sales pitch.</p>
<p class="sig">Warm regards</p>
</body></html>`,
  },
];

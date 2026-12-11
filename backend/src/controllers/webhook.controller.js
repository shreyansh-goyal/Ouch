// POST /api/webhooks/stripe  (raw body; Stripe signs it)
// invoice.finalized -> the credit is on an invoice; invoice.paid -> that invoice was charged.
// Locally: stripe listen --forward-to localhost:5000/api/webhooks/stripe
//          and put the whsec_... it prints into backend/.env as STRIPE_WEBHOOK_SECRET.
const Stripe = require("stripe");
const { StripeEvent } = require("../models");
const { syncInvoice } = require("../services/invoiceSync.service");

const HANDLED = new Set(["invoice.finalized", "invoice.paid", "invoice.payment_failed", "invoice.updated", "checkout.session.completed"]);

exports.stripe = async (req, res) => {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return res.status(503).json({ error: "STRIPE_WEBHOOK_SECRET is not set" });

  let event;
  try {
    // Only the signature is checked here; no API call is made with this client
    event = Stripe.webhooks.constructEvent(req.body, req.headers["stripe-signature"], secret);
  } catch (err) {
    return res.status(400).json({ error: `Bad signature: ${err.message}` });
  }

  if (!HANDLED.has(event.type)) return res.json({ received: true, ignored: event.type });

  // Stripe may deliver the same event more than once
  try {
    await StripeEvent.create({ eventId: event.id, type: event.type });
  } catch (err) {
    if (err.code === 11000) return res.json({ received: true, duplicate: true });
    throw err;
  }

  if (event.type === "checkout.session.completed") {
    // A client finished buying racks in the portal (the redirect back does this too)
    const { completeCheckout } = require("../services/portal.service");
    const r = await completeCheckout(event.data.object.id);
    return res.json({ received: true, checkout: r.state });
  }
  const updated = await syncInvoice(event.data.object);
  res.json({ received: true, updated });
};

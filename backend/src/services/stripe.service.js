const Stripe = require("stripe");
const ApiError = require("../utils/ApiError");

// Your own Stripe account. Test keys only, unless STRIPE_ALLOW_LIVE=true.
let client;
function getStripe() {
  if (client) return client;
  const key = process.env.STRIPE_SECRET_KEY || process.env.MERCHANT_SANDBOX_STRIPE_KEY;
  if (!key) throw new ApiError(503, "Stripe is not configured: set STRIPE_SECRET_KEY in the backend .env");
  if (!/^(sk|rk)_test_/.test(key) && process.env.STRIPE_ALLOW_LIVE !== "true") {
    throw new ApiError(503, "Refusing to use a live Stripe key (set STRIPE_ALLOW_LIVE=true to allow)");
  }
  return (client = new Stripe(key));
}

// Turn Stripe errors into messages the approval screen can show
function stripeError(err) {
  if (err instanceof ApiError) return err;
  if (err && err.type && err.type.startsWith("Stripe")) {
    const status = err.type === "StripeInvalidRequestError" || err.type === "StripeCardError" ? 422 : 502;
    return new ApiError(status, `Stripe: ${err.message}`);
  }
  return err;
}

// Every Stripe customer that carries an ouch_ref (lists instead of searching: the Search API isn't
// available everywhere). Test mode: customers inside a test clock are only listed per clock.
async function listRefCustomers() {
  const stripe = getStripe();
  const found = new Map();
  const scan = async (params) => {
    for await (const c of stripe.customers.list({ limit: 100, ...params })) {
      if (c.metadata && c.metadata.ouch_ref) found.set(c.id, c);
    }
  };
  await scan({});
  try {
    for await (const clock of stripe.testHelpers.testClocks.list({ limit: 100 })) await scan({ test_clock: clock.id });
  } catch (err) {
    if (!(err && err.type === "StripeInvalidRequestError")) throw err; // live keys can't list test clocks
  }
  return [...found.values()];
}

// All Stripe customers whose metadata ouch_ref equals ref
async function findCustomersByRef(ref) {
  return (await listRefCustomers()).filter((c) => c.metadata.ouch_ref === ref);
}

// Clients billed in one currency, for picking the customer when a contract has no reference:
// [{ id, ref, name, email, baseCents }] where baseCents is the fixed monthly fee of the live subscription
async function listClients(currency) {
  try {
    const out = [];
    for (const c of await listRefCustomers()) {
      const { subscriptions } = await listBilling(c.id, currency);
      if (subscriptions.length) out.push({ id: c.id, ref: c.metadata.ouch_ref, name: c.name || null, email: c.email || null, baseCents: subscriptions[0].amountCents });
    }
    return out;
  } catch (err) {
    throw stripeError(err);
  }
}

// Find the Stripe customer for an Ouch customer: by the saved id, else by metadata ouch_ref = customer.ref.
// Exactly one match is required.
async function resolveCustomer(customer) {
  const stripe = getStripe();
  try {
    if (customer.stripeCustomerId) {
      const c = await stripe.customers.retrieve(customer.stripeCustomerId);
      if (!c.deleted) return c;
    }
    if (!customer.ref) throw new ApiError(422, `${customer.name} has no reference, so it can't be matched in Stripe`);
    const found = await findCustomersByRef(customer.ref);
    if (found.length === 0) throw new ApiError(422, `No Stripe customer has metadata ouch_ref = ${customer.ref}`);
    if (found.length > 1) {
      throw new ApiError(422, `${found.length} Stripe customers have ouch_ref = ${customer.ref}: ${found.map((c) => c.id).join(", ")}`);
    }
    const match = found[0];
    customer.stripeCustomerId = match.id;
    await customer.save();
    return match;
  } catch (err) {
    throw stripeError(err);
  }
}

// The latest paid invoice in the contract's currency, with room left to credit
async function findInvoice(stripeCustomerId, currency, amountCents) {
  try {
    const { data } = await getStripe().invoices.list({ customer: stripeCustomerId, status: "paid", limit: 20 });
    const inv = data.find((i) => i.currency === currency);
    if (!inv) throw new ApiError(422, `No paid ${currency.toUpperCase()} invoice found for this customer in Stripe`);
    const credited = (inv.post_payment_credit_notes_amount || 0) + (inv.pre_payment_credit_notes_amount || 0);
    const room = inv.total - credited;
    if (amountCents > room) {
      throw new ApiError(422, `Credit ${amountCents / 100} is more than what's left to credit on invoice ${inv.number || inv.id} (${room / 100})`);
    }
    return inv;
  } catch (err) {
    throw stripeError(err);
  }
}

// Create the credit note.
//  credit -> credit_amount: goes to the customer's balance and reduces the next invoice
//  refund -> refund_amount if Stripe collected the payment, else out_of_band_amount (refunded outside Stripe)
async function createCreditNote({ invoice, amountCents, outcome, description, idempotencyKey, metadata }) {
  try {
    let mode = "credit_amount";
    if (outcome === "refund") {
      // Refund to the card only if Stripe actually collected the money; otherwise it was paid outside Stripe
      const { data } = await getStripe().invoicePayments.list({ invoice: invoice.id, limit: 20 });
      const collected = data.some((p) => p.status === "paid" && p.payment && p.payment.type === "payment_intent");
      mode = collected ? "refund_amount" : "out_of_band_amount";
    }
    const note = await getStripe().creditNotes.create(
      {
        invoice: invoice.id,
        [mode]: amountCents,
        lines: [{ type: "custom_line_item", description, quantity: 1, unit_amount: amountCents }],
        memo: description,
        metadata,
      },
      { idempotencyKey } // a retried approval returns the same credit note instead of a second one
    );
    return { note, mode };
  } catch (err) {
    throw stripeError(err);
  }
}

// The approved SLA credit as a NEGATIVE pending invoice item: Stripe adds it to the customer's
// next invoice automatically (next to the base fee and the month's bandwidth).
async function createCreditItem({ stripeCustomerId, currency, amountCents, description, metadata, idempotencyKey }) {
  try {
    return await getStripe().invoiceItems.create(
      {
        customer: stripeCustomerId,
        currency,
        amount: -Math.abs(amountCents),
        description,
        metadata: { ...metadata, ouch_sla_credit: "true" },
      },
      { idempotencyKey } // a retried approval returns the same item instead of a second one
    );
  } catch (err) {
    throw stripeError(err);
  }
}

// A customer's live subscriptions and paid/open invoices in one currency (read-only, plain data)
async function listBilling(stripeCustomerId, currency) {
  const stripe = getStripe();
  const cur = (currency || "usd").toLowerCase();
  const live = ["active", "trialing", "past_due"];
  // The fixed monthly fee: licensed items only (metered usage such as bandwidth has no fixed amount)
  const subAmount = (s) =>
    s.items.data
      .filter((it) => it.price?.recurring?.usage_type !== "metered")
      .reduce((sum, it) => sum + (it.price?.unit_amount || 0) * (it.quantity || 1), 0);
  try {
    const subs = (await stripe.subscriptions.list({ customer: stripeCustomerId, status: "all", limit: 20 })).data;
    const invoices = (await stripe.invoices.list({ customer: stripeCustomerId, limit: 20 })).data;
    return {
      subscriptions: subs
        .filter((s) => live.includes(s.status) && s.currency === cur)
        .map((s) => ({ id: s.id, status: s.status, amountCents: subAmount(s), currency: s.currency })),
      invoices: invoices
        .filter((i) => (i.status === "paid" || i.status === "open") && i.currency === cur)
        .map((i) => ({ id: i.id, number: i.number, status: i.status, amountCents: i.total, currency: i.currency })),
    };
  } catch (err) {
    throw stripeError(err);
  }
}

// What the customer is billed for a month, from the invoice that settles it: the one whose metered
// (usage) line covers that month. Before the month closes that's the upcoming invoice (preview);
// afterwards it's a real invoice. Base = licensed subscription lines on that invoice (billed in
// advance, same price every month); usage = metered lines for the month. Invoice items (such as
// Ouch's own SLA credits) are ignored, so a second approval isn't calculated on a reduced total.
// Returns null when no invoice covers the month. Cached for 60 s; pass fresh to skip the cache.
const chargesCache = new Map();
async function chargesForMonth(stripeCustomerId, range, { fresh = false } = {}) {
  const cacheKey = `${stripeCustomerId}:${range.start.toISOString()}`;
  const hit = chargesCache.get(cacheKey);
  if (!fresh && hit && Date.now() - hit.at < 60 * 1000) return hit.value;

  const stripe = getStripe();
  const from = range.start.getTime() / 1000;
  const to = range.end.getTime() / 1000;
  try {
    const subs = (await stripe.subscriptions.list({ customer: stripeCustomerId, status: "all", limit: 10 })).data;
    const metered = new Set();
    for (const s of subs) for (const it of s.items.data) if (it.price?.recurring?.usage_type === "metered") metered.add(it.id);

    const subLine = (l) => l.parent?.type === "subscription_item_details" ? l.parent.subscription_item_details : null;
    const usageLines = (inv) =>
      inv.lines.data.filter((l) => {
        const d = subLine(l);
        return d && metered.has(d.subscription_item) && l.period.start >= from && l.period.start < to;
      });

    let invoice = null;
    let source = null;
    const live = subs.find((s) => ["active", "trialing", "past_due"].includes(s.status));
    if (live) {
      const preview = await stripe.invoices.createPreview({ customer: stripeCustomerId, subscription: live.id });
      if (usageLines(preview).length) [invoice, source] = [preview, "upcoming invoice"];
    }
    if (!invoice) {
      const { data } = await stripe.invoices.list({ customer: stripeCustomerId, limit: 12 });
      const found = data.find((inv) => inv.status !== "void" && usageLines(inv).length);
      if (found) [invoice, source] = [found, `invoice ${found.number || found.id}`];
    }

    let value = null;
    if (invoice) {
      const usage = usageLines(invoice);
      const base = invoice.lines.data.filter((l) => {
        const d = subLine(l);
        return d && !metered.has(d.subscription_item) && !d.proration;
      });
      value = {
        baseCents: base.reduce((sum, l) => sum + l.amount, 0),
        usageCents: usage.reduce((sum, l) => sum + l.amount, 0),
        usageQuantity: usage.reduce((sum, l) => sum + (l.quantity || 0), 0),
        currency: invoice.currency,
        source,
        invoiceId: invoice.id && !invoice.id.startsWith("upcoming") ? invoice.id : null,
        hostedInvoiceUrl: invoice.hosted_invoice_url || null,
        invoice: invoice.id && !invoice.id.startsWith("upcoming")
          ? { number: invoice.number, status: invoice.status, totalCents: invoice.total, paidCents: invoice.amount_paid }
          : { status: "upcoming", totalCents: invoice.total },
      };
    }
    chargesCache.set(cacheKey, { at: Date.now(), value });
    return value;
  } catch (err) {
    throw stripeError(err);
  }
}

// Wrapped so callers get readable errors
async function findStripeCustomers(ref) {
  try {
    return (await findCustomersByRef(ref)).map((c) => ({ id: c.id, name: c.name || null, email: c.email || null }));
  } catch (err) {
    throw stripeError(err);
  }
}

const clearChargesCache = () => chargesCache.clear();

// A customer's "now" in Stripe: its test clock's time if it has one, else the real time.
// Usage must be stamped at this time, or Stripe rejects it (future) or bills it to a closed period (past).
const clockCache = new Map();
async function customerNow(stripeCustomerId) {
  if (!stripeCustomerId) return new Date();
  const hit = clockCache.get(stripeCustomerId);
  if (hit && Date.now() - hit.at < 15000) return hit.now;
  const sc = await getStripe().customers.retrieve(stripeCustomerId, { expand: ["test_clock"] });
  const now = sc.test_clock?.frozen_time ? new Date(sc.test_clock.frozen_time * 1000) : new Date();
  clockCache.set(stripeCustomerId, { at: Date.now(), now });
  return now;
}
const forgetCustomerNow = (id) => (id ? clockCache.delete(id) : clockCache.clear());

module.exports = {
  customerNow,
  forgetCustomerNow,
  getStripe,
  resolveCustomer,
  findInvoice,
  createCreditNote,
  createCreditItem,
  findStripeCustomers,
  listBilling,
  listClients,
  chargesForMonth,
  clearChargesCache,
};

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

// All Stripe customers whose metadata ouch_ref equals ref.
// (Lists instead of searching: the Search API isn't available everywhere.)
async function findCustomersByRef(ref) {
  const stripe = getStripe();
  const found = new Map();
  const scan = async (params) => {
    for await (const c of stripe.customers.list({ limit: 100, ...params })) {
      if (c.metadata && c.metadata.ouch_ref === ref) found.set(c.id, c);
    }
  };
  await scan({});
  // Test mode: customers inside a simulation (test clock) are only listed per clock
  try {
    for await (const clock of stripe.testHelpers.testClocks.list({ limit: 100 })) await scan({ test_clock: clock.id });
  } catch (err) {
    if (!(err && err.type === "StripeInvalidRequestError")) throw err; // live keys can't list test clocks
  }
  return [...found.values()];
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

// Wrapped so callers get readable errors
async function findStripeCustomers(ref) {
  try {
    return (await findCustomersByRef(ref)).map((c) => ({ id: c.id, name: c.name || null, email: c.email || null }));
  } catch (err) {
    throw stripeError(err);
  }
}

module.exports = { resolveCustomer, findInvoice, createCreditNote, findStripeCustomers, listBilling };

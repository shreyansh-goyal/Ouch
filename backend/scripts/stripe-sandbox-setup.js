// Finishes the merchant sandbox setup from docs/stripe-sandbox/README.md through the API,
// for Stripe accounts (e.g. India) where cards can't be added to customers in the dashboard.
//
// For each of the three demo customers (found by metadata ouch_ref):
//   1. creates the monthly subscription with the right price, billed by invoice, if none is active
//   2. marks the first invoice as paid out of band (as if paid by bank transfer)
// Then prints the IDs. Safe to run more than once.
//
// Needs MERCHANT_SANDBOX_STRIPE_KEY=sk_test_... in backend/.env (the SANDBOX key, never live).
// Run: npm run stripe:sandbox-setup
require("dotenv").config({ quiet: true });
const StripeModule = require("stripe");

const key = process.env.MERCHANT_SANDBOX_STRIPE_KEY;
if (!key) {
  console.error("Set MERCHANT_SANDBOX_STRIPE_KEY=sk_test_... in backend/.env first.");
  process.exit(1);
}
if (!key.startsWith("sk_test_")) {
  console.error("Refusing to run: MERCHANT_SANDBOX_STRIPE_KEY must be a test/sandbox key (sk_test_...).");
  process.exit(1);
}

const stripe = (StripeModule.default || StripeModule)(key);

const CLIENTS = [
  { ref: "NW-001", name: "Northwind", amount: 250000 },
  { ref: "GX-002", name: "Globex", amount: 120000 },
  { ref: "IH-003", name: "Initech", amount: 400000 },
];
const PRODUCT_NAME = "User API service";

// Stripe's Search API isn't available in every region (e.g. India), so list and filter instead.
async function listAll(resource, params = {}) {
  const out = [];
  for await (const item of resource.list({ limit: 100, ...params })) out.push(item);
  return out;
}

async function findPrice(amount) {
  const products = (await listAll(stripe.products, { active: true })).filter((p) => p.name === PRODUCT_NAME);
  for (const product of products) {
    const prices = await stripe.prices.list({ product: product.id, active: true, type: "recurring", limit: 100 });
    const match = prices.data.find((p) => p.unit_amount === amount && p.recurring?.interval === "month");
    if (match) return match;
  }
  return null;
}

async function setupClient(c, allCustomers) {
  const found = allCustomers.filter((cu) => cu.metadata?.ouch_ref === c.ref);
  if (found.length === 0) throw new Error(`no customer with metadata ouch_ref = ${c.ref}`);
  if (found.length > 1) throw new Error(`${found.length} customers have ouch_ref = ${c.ref}; keep only one`);
  const customer = found[0];

  const price = await findPrice(c.amount);
  if (!price) throw new Error(`no active monthly price of ${c.amount / 100} on product "${PRODUCT_NAME}"`);
  if (price.currency !== "usd") console.warn(`  note: ${c.name} price is in ${price.currency.toUpperCase()}, not USD`);

  // 1. Subscription, billed by invoice (India-registered accounts need the customer to
  //    approve recurring card charges, which a script can't do).
  const subs = await stripe.subscriptions.list({ customer: customer.id, status: "all", limit: 100 });
  let sub = subs.data.find((s) => ["active", "trialing", "past_due", "incomplete"].includes(s.status));
  if (sub) {
    console.log(`  subscription: already exists (${sub.status})`);
  } else {
    sub = await stripe.subscriptions.create({
      customer: customer.id,
      items: [{ price: price.id }],
      collection_method: "send_invoice",
      days_until_due: 30,
    });
    console.log(`  subscription: created (${sub.status}), billed by invoice`);
  }

  // 2. Mark the first invoice as paid outside Stripe (as if paid by bank transfer)
  let invoice = await stripe.invoices.retrieve(sub.latest_invoice);
  if (invoice.status === "draft") invoice = await stripe.invoices.finalizeInvoice(invoice.id);
  if (invoice.status === "open") {
    invoice = await stripe.invoices.pay(invoice.id, { paid_out_of_band: true });
    console.log(`  invoice: ${invoice.id} marked paid (out of band)`);
  } else {
    console.log(`  invoice: ${invoice.id} is ${invoice.status}`);
  }

  sub = await stripe.subscriptions.retrieve(sub.id);
  if (sub.status !== "active") console.warn(`  WARNING: subscription status is "${sub.status}", expected "active"`);

  return {
    client: c.name,
    ref: c.ref,
    customer: customer.id,
    subscription: sub.id,
    price: price.id,
    invoice: invoice.id,
    invoiceStatus: invoice.status,
    status: sub.status,
  };
}

(async () => {
  const rows = [];
  // Customers inside a test clock (simulation) are only listed when asked for by clock,
  // so collect normal customers plus the customers of every test clock.
  const byId = new Map((await listAll(stripe.customers)).map((cu) => [cu.id, cu]));
  for (const clock of await listAll(stripe.testHelpers.testClocks)) {
    for (const cu of await listAll(stripe.customers, { test_clock: clock.id })) byId.set(cu.id, cu);
  }
  const allCustomers = [...byId.values()]; // de-duplicated by id
  for (const c of CLIENTS) {
    console.log(`${c.name} (${c.ref})`);
    try {
      rows.push(await setupClient(c, allCustomers));
    } catch (err) {
      console.error(`  FAILED: ${err.message}`);
      rows.push({ client: c.name, ref: c.ref, error: err.message });
    }
  }
  console.log("\nIDs:");
  console.table(rows);
  if (rows.some((r) => r.error || r.status !== "active")) process.exitCode = 1;
})();

// Seeds the Ouch v2 demo (PRD v2, section 10): three clients abroad on metered Stripe bills.
//
// Stripe (test keys only):
//   - meter bandwidth_gb (sum), products "Dedicated server" + "Bandwidth", prices in USD, EUR, GBP
//   - per client: a test clock frozen at the start of the month, a customer with ouch_ref metadata
//     and an address abroad, card 4242, a subscription (base in advance + bandwidth in arrears),
//     the first invoice paid, the clock moved to now, and one month of bandwidth as a meter event
//   - earlier demo data is removed: test clocks named "ouch-demo ..." are deleted (with their
//     customers), and older customers that still carry an ouch_ref have it renamed to
//     ouch_ref_retired so references stay unique
// MongoDB:
//   - DELETES all customers, contracts, incidents, credits, events and usage totals (admin and portal logins are
//     kept; portal logins lose their old customer and can buy racks again)
//   - creates the three customers for one Ouch login, plus Kestrel's seeded maintenance incident
//
// Usage: npm run seed -- [--email you@example.com] [--with-contracts]
//   --email           the Ouch login that owns the demo (default: the only login, if there is just one)
//   --with-contracts  also save the Northwind and Kestrel contracts (rule sets from samples/ANSWER-KEY.md),
//                     as they would be before going on stage; Brightwave is left for the live agent demo
require("../src/config/env");
const mongoose = require("mongoose");
const Stripe = require("stripe");
const fs = require("node:fs");
const path = require("node:path");
const { Merchant, Customer, Contract, Incident, Credit, Event, StripeEvent, PortalUser, Usage } = require("../src/models");

const SEED = "v2";
const CLOCK_PREFIX = "ouch-demo ";
const METER_EVENT = "bandwidth_gb";

const CLIENTS = [
  {
    ref: "NW-001", name: "Northwind Retail Inc.", email: "billing@northwind-retail.test",
    currency: "usd", baseCents: 200000, gbRateCents: "5", gb: 4800,
    address: { line1: "500 Howard St", city: "San Francisco", state: "CA", postal_code: "94105", country: "US" },
  },
  {
    ref: "BW-002", name: "Brightwave GmbH", email: "rechnung@brightwave.test",
    currency: "eur", baseCents: 180000, gbRateCents: "4", gb: 12000,
    address: { line1: "Friedrichstrasse 100", city: "Berlin", postal_code: "10117", country: "DE" },
  },
  {
    ref: "KS-003", name: "Kestrel Analytics Ltd", email: "accounts@kestrel-analytics.test",
    currency: "gbp", baseCents: 150000, gbRateCents: "4", gb: 6000,
    address: { line1: "10 Finsbury Square", city: "London", postal_code: "EC2A 1AF", country: "GB" },
  },
];

const key = process.env.STRIPE_SECRET_KEY || process.env.MERCHANT_SANDBOX_STRIPE_KEY;
if (!/^(sk|rk)_test_/.test(key || "")) {
  console.error("Refusing to run: set a Stripe TEST key (sk_test_...) as STRIPE_SECRET_KEY in backend/.env");
  process.exit(1);
}
const stripe = new Stripe(key);

const sec = (d) => Math.floor(d.getTime() / 1000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const money = (cents, cur) => `${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })} ${cur.toUpperCase()}`;

async function listAll(resource, params = {}) {
  const out = [];
  for await (const item of resource.list({ limit: 100, ...params })) out.push(item);
  return out;
}

async function waitForClock(id) {
  for (let i = 0; i < 240; i++) {
    const c = await stripe.testHelpers.testClocks.retrieve(id);
    if (c.status === "ready") return c;
    if (c.status === "internal_failure") throw new Error(`Test clock ${id} failed to advance`);
    await sleep(2000);
  }
  throw new Error(`Test clock ${id} still advancing after 8 minutes`);
}

// ---------- Stripe ----------

async function cleanStripe() {
  const clocks = await listAll(stripe.testHelpers.testClocks);
  let deleted = 0;
  for (const c of clocks.filter((c) => (c.name || "").startsWith(CLOCK_PREFIX))) {
    await stripe.testHelpers.testClocks.del(c.id); // also deletes its customers and subscriptions
    deleted++;
  }
  // Older customers (outside our clocks) that still carry an ouch_ref: retire the reference
  const remaining = clocks.filter((c) => !(c.name || "").startsWith(CLOCK_PREFIX));
  const customers = [...(await listAll(stripe.customers))];
  for (const c of remaining) customers.push(...(await listAll(stripe.customers, { test_clock: c.id })));
  let retired = 0;
  for (const c of customers) {
    if (c.deleted || !c.metadata?.ouch_ref) continue;
    await stripe.customers.update(c.id, { metadata: { ouch_ref: "", ouch_ref_retired: c.metadata.ouch_ref } });
    retired++;
  }
  console.log(`Stripe cleanup: ${deleted} old demo test clocks deleted, ${retired} older customers' ouch_ref retired`);
}

async function ensureCatalog() {
  let meter = (await listAll(stripe.billing.meters)).find((m) => m.event_name === METER_EVENT && m.status === "active");
  if (!meter) {
    meter = await stripe.billing.meters.create({
      display_name: "Bandwidth (GB)",
      event_name: METER_EVENT,
      default_aggregation: { formula: "sum" },
      customer_mapping: { type: "by_id", event_payload_key: "stripe_customer_id" },
      value_settings: { event_payload_key: "value" },
    });
  }

  const products = await listAll(stripe.products, { active: true });
  const product = async (kind, name) =>
    products.find((p) => p.metadata?.ouch_product === kind) ||
    stripe.products.create({ name, metadata: { ouch_product: kind } });
  const base = await product("base", "Dedicated server");
  const bandwidth = await product("bandwidth", "Bandwidth");

  const prices = {};
  for (const c of CLIENTS) {
    const keys = { base: `ouch_base_${c.currency}`, bandwidth: `ouch_bandwidth_${c.currency}` };
    const { data } = await stripe.prices.list({ lookup_keys: Object.values(keys), active: true, limit: 10 });
    const find = (k) => data.find((p) => p.lookup_key === k);
    prices[c.currency] = {
      base:
        find(keys.base) ||
        (await stripe.prices.create({
          product: base.id, currency: c.currency, unit_amount: c.baseCents,
          recurring: { interval: "month" }, lookup_key: keys.base, nickname: `Dedicated server (${c.currency.toUpperCase()})`,
        })),
      bandwidth:
        find(keys.bandwidth) ||
        (await stripe.prices.create({
          product: bandwidth.id, currency: c.currency, unit_amount_decimal: c.gbRateCents,
          recurring: { interval: "month", usage_type: "metered", meter: meter.id },
          lookup_key: keys.bandwidth, nickname: `Bandwidth per GB (${c.currency.toUpperCase()})`,
        })),
    };
    if (prices[c.currency].base.unit_amount !== c.baseCents) {
      throw new Error(`Price ${keys.base} exists with a different amount; archive it in Stripe and rerun`);
    }
  }
  console.log(`Stripe catalog ready: meter ${meter.id}, 2 products, 6 prices`);
  return prices;
}

async function createClient(c, prices, monthStart) {
  const clock = await stripe.testHelpers.testClocks.create({ frozen_time: sec(monthStart), name: CLOCK_PREFIX + c.ref });
  const customer = await stripe.customers.create({
    name: c.name, email: c.email, address: c.address, test_clock: clock.id,
    metadata: { ouch_ref: c.ref, ouch_seed: SEED },
  });
  const pm = await stripe.paymentMethods.attach("pm_card_visa", { customer: customer.id });
  await stripe.customers.update(customer.id, { invoice_settings: { default_payment_method: pm.id } });
  const sub = await stripe.subscriptions.create({
    customer: customer.id,
    collection_method: "charge_automatically",
    items: [{ price: prices.base.id }, { price: prices.bandwidth.id }],
    description: "Dedicated server hosting and bandwidth (export of services)",
    metadata: { ouch_ref: c.ref, ouch_seed: SEED },
  });
  // India accounts need 3DS approval for the first recurring charge; paying it server-side
  // clears that, and renewals then charge the card automatically (checked on 2026-12-11).
  let first = await stripe.invoices.retrieve(sub.latest_invoice);
  if (first.status === "open") first = await stripe.invoices.pay(first.id, { payment_method: pm.id });
  if (first.status !== "paid") throw new Error(`${c.ref}: first invoice is ${first.status}, not paid`);
  return { clock, customer, sub };
}

// ---------- MongoDB ----------

async function pickMerchant() {
  const args = process.argv.slice(2);
  const i = args.indexOf("--email");
  if (i >= 0) {
    const email = String(args[i + 1] || "").toLowerCase();
    const m = await Merchant.findOne({ email });
    if (!m) throw new Error(`No Ouch login with email ${email}`);
    return m;
  }
  const all = await Merchant.find({}, "name email");
  if (all.length === 1) return all[0];
  if (all.length === 0) throw new Error("No Ouch login yet: sign up in the app first, then rerun");
  throw new Error(`${all.length} Ouch logins exist; pass --email to pick one (${all.map((m) => m.email).join(", ")})`);
}

// First Sunday of the month, 02:10-03:05 UTC: inside Kestrel's Sunday 02:00-04:00 maintenance window
function kestrelMaintenance(monthStart) {
  const d = new Date(monthStart);
  while (d.getUTCDay() !== 0) d.setUTCDate(d.getUTCDate() + 1);
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 2, 10));
  return { start, end: new Date(start.getTime() + 55 * 60 * 1000) };
}

// ---------- main ----------

async function main() {
  await mongoose.connect(process.env.MONGO_URI);
  const merchant = await pickMerchant();
  console.log(`Demo owner: ${merchant.name} (${merchant.email})`);

  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  // Where the clocks stop: shortly before now, and never past the month (Close month does that)
  const clockTo = new Date(Math.min(now.getTime() - 10 * 60 * 1000, monthEnd.getTime() - 60 * 60 * 1000));
  const maint = kestrelMaintenance(monthStart);
  if (maint.end > now) throw new Error("Run the seed after the first Sunday of the month (Kestrel's maintenance incident must be in the past)");

  await cleanStripe();
  const prices = await ensureCatalog();

  const made = {};
  for (const c of CLIENTS) {
    made[c.ref] = await createClient(c, prices[c.currency], monthStart);
    console.log(`${c.ref}: ${made[c.ref].customer.id} on clock ${made[c.ref].clock.id}, first invoice paid`);
  }

  // Move every clock to now, then report one month of bandwidth
  await Promise.all(Object.values(made).map((m) => stripe.testHelpers.testClocks.advance(m.clock.id, { frozen_time: sec(clockTo) })));
  await Promise.all(Object.values(made).map((m) => waitForClock(m.clock.id)));
  for (const c of CLIENTS) {
    await stripe.billing.meterEvents.create({
      event_name: METER_EVENT,
      timestamp: sec(clockTo) - 60 * 60,
      identifier: `ouch-seed-${made[c.ref].customer.id}`,
      payload: { stripe_customer_id: made[c.ref].customer.id, value: String(c.gb) },
    });
  }
  console.log(`Clocks at ${clockTo.toISOString()}; bandwidth reported`);

  // MongoDB: wipe demo data, keep logins
  const wiped = {
    customers: (await Customer.deleteMany({})).deletedCount,
    contracts: (await Contract.deleteMany({})).deletedCount,
    incidents: (await Incident.deleteMany({})).deletedCount,
    credits: (await Credit.deleteMany({})).deletedCount,
    events: (await Event.deleteMany({})).deletedCount,
    stripeEvents: (await StripeEvent.deleteMany({})).deletedCount,
    usage: (await Usage.deleteMany({})).deletedCount,
    portalLinks: (await PortalUser.updateMany({ customerId: { $ne: null } }, { customerId: null })).modifiedCount,
  };
  console.log("MongoDB wiped:", wiped);
  const ids = {};
  for (const c of CLIENTS) {
    const doc = await Customer.create({
      merchantId: merchant._id, name: c.name, email: c.email, ref: c.ref, stripeCustomerId: made[c.ref].customer.id,
    });
    ids[c.ref] = doc._id;
    // The month's bandwidth reported so far (live screens; Stripe has the same total on its meter)
    await Usage.create({ customerId: doc._id, month: monthStart.toISOString().slice(0, 7), gb: c.gb, lastAt: clockTo });
  }
  await Incident.create({
    merchantId: merchant._id, customerId: ids["KS-003"], startedAt: maint.start, endedAt: maint.end, open: false,
    source: "seed", note: "Planned work during Kestrel's Sunday maintenance window",
  });
  console.log(`MongoDB: 3 customers created, Kestrel incident ${maint.start.toISOString()} - ${maint.end.toISOString()}`);

  if (process.argv.includes("--with-contracts")) {
    const sample = (f) => fs.readFileSync(path.join(__dirname, "../samples", f), "utf8");
    const common = { merchantId: merchant._id, outcome: "credit", billingTiming: "advance" };
    await Contract.create({
      ...common, customerId: ids["NW-001"], customerReference: "NW-001", billingEmail: "billing@northwind-retail.test",
      feeCents: 200000, currency: "usd", promisedUptime: 99.9, ruleType: "tiered_percent", chargesBasis: "base_and_usage", capPercent: 30,
      tiers: [{ maxUptime: 99.9, inclusive: false, discountPercent: 10 }, { maxUptime: 99, inclusive: false, discountPercent: 25 }],
      sourceText: sample("01-northwind.md"),
    });
    await Contract.create({
      ...common, customerId: ids["KS-003"], customerReference: "KS-003", billingEmail: "accounts@kestrel-analytics.test",
      feeCents: 150000, currency: "gbp", promisedUptime: 99.9, ruleType: "tiered_percent", chargesBasis: "base",
      tiers: [{ maxUptime: 99.9, inclusive: false, discountPercent: 10 }, { maxUptime: 99.5, inclusive: false, discountPercent: 20 }],
      exclusions: { windows: [{ day: "sunday", start: "02:00", end: "04:00", timeZone: "UTC" }], minOutageMinutes: 5 },
      sourceText: sample("03-kestrel.md"),
    });
    console.log("MongoDB: Northwind and Kestrel contracts saved");
  }

  // Check: the upcoming invoices (meter events are aggregated asynchronously, so poll)
  console.log("\nUpcoming invoices (expected: base + bandwidth):");
  for (const c of CLIENTS) {
    const expected = c.baseCents + c.gb * Number(c.gbRateCents);
    let preview;
    for (let i = 0; i < 20; i++) {
      preview = await stripe.invoices.createPreview({ customer: made[c.ref].customer.id, subscription: made[c.ref].sub.id });
      if (preview.total === expected) break;
      await sleep(3000);
    }
    const ok = preview.total === expected ? "OK " : "MISMATCH";
    console.log(`  ${ok} ${c.ref} ${c.name}: ${money(preview.total, c.currency)} (expected ${money(expected, c.currency)})`);
    for (const l of preview.lines.data) console.log(`        ${l.description}: ${money(l.amount, c.currency)}`);
  }
}

main()
  .catch((err) => {
    console.error("\nSeed failed:", err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());

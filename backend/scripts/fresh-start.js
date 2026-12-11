// Fresh start: removes every customer so the whole flow can be run again from the portal.
//
// Stripe (test keys only): deletes every test clock named "ouch-demo ..." (Ouch puts each customer
//   on one), which also deletes its customers, subscriptions and invoices. Customers outside those
//   clocks that still carry an ouch_ref get it renamed to ouch_ref_retired. Products, prices and the
//   bandwidth meter are kept.
// MongoDB: DELETES all customers, contracts, incidents, credits, usage totals, monitoring events,
//   webhook records and portal logins. Ouch admin logins are kept.
//
// Usage: npm run fresh -- --yes      (without --yes it only shows what would be deleted)
require("../src/config/env");
const mongoose = require("mongoose");
const Stripe = require("stripe");
const { Customer, Contract, Incident, Credit, Event, StripeEvent, PortalUser, Usage } = require("../src/models");

const CLOCK_PREFIX = "ouch-demo ";
const confirmed = process.argv.includes("--yes");

const key = process.env.STRIPE_SECRET_KEY || process.env.MERCHANT_SANDBOX_STRIPE_KEY;
if (!/^(sk|rk)_test_/.test(key || "")) {
  console.error("Refusing to run: set a Stripe TEST key (sk_test_...) as STRIPE_SECRET_KEY in backend/.env");
  process.exit(1);
}
const stripe = new Stripe(key);

async function listAll(resource, params = {}) {
  const out = [];
  for await (const item of resource.list({ limit: 100, ...params })) out.push(item);
  return out;
}

async function main() {
  await mongoose.connect(process.env.MONGO_URI);

  const clocks = (await listAll(stripe.testHelpers.testClocks)).filter((c) => (c.name || "").startsWith(CLOCK_PREFIX));
  const loose = (await listAll(stripe.customers)).filter((c) => !c.deleted && c.metadata?.ouch_ref);
  const db = {
    customers: Customer, contracts: Contract, incidents: Incident, credits: Credit, usage: Usage,
    events: Event, stripeEvents: StripeEvent, portalLogins: PortalUser,
  };
  const counts = {};
  for (const [name, model] of Object.entries(db)) counts[name] = await model.countDocuments();

  console.log(`Stripe test clocks to delete: ${clocks.map((c) => c.name.slice(CLOCK_PREFIX.length)).join(", ") || "none"}`);
  console.log(`Stripe customers outside clocks to retire: ${loose.length}`);
  console.log(`Database records to delete: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  if (!confirmed) {
    console.log("\nNothing deleted. Run again with --yes to delete all of the above (it cannot be undone).");
    return;
  }

  for (const c of clocks) await stripe.testHelpers.testClocks.del(c.id); // with its customers and subscriptions
  for (const c of loose) await stripe.customers.update(c.id, { metadata: { ouch_ref: "", ouch_ref_retired: c.metadata.ouch_ref } });
  for (const model of Object.values(db)) await model.deleteMany({});
  console.log("\nDone. Every customer is gone; admin logins, Stripe products, prices and the meter are kept.");
  console.log("Restart the backend and the control room, then sign up in the portal to start the flow again.");
}

main()
  .catch((err) => {
    console.error("Fresh start failed:", err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());

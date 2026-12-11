// The self-serve portal: clients sign up, buy racks through Stripe Checkout, and become Nimbus customers
// with the standard SLA. Each portal customer gets its own Stripe test clock (demo), so Close month
// bills them like everyone else.
const crypto = require("node:crypto");
const { Customer, Contract, Merchant, PortalUser } = require("../models");
const stripeSvc = require("./stripe.service");
const plans = require("../config/plans");
const ApiError = require("../utils/ApiError");

const sec = (ms) => Math.floor(ms / 1000);

// Portal customers belong to Nimbus's admin account: PORTAL_MERCHANT_EMAIL, else the first account created
async function nimbusMerchant() {
  const email = process.env.PORTAL_MERCHANT_EMAIL;
  const m = email ? await Merchant.findOne({ email: email.toLowerCase() }) : await Merchant.findOne().sort({ createdAt: 1 });
  if (!m) throw new ApiError(503, "The portal isn't set up yet: Nimbus has no admin account");
  return m;
}

// The two portal prices in Stripe (created once, found again by lookup key)
let catalog = null;
async function portalCatalog() {
  if (catalog) return catalog;
  const stripe = stripeSvc.getStripe();
  const find = async (key) => (await stripe.prices.list({ lookup_keys: [key], active: true, limit: 1 })).data[0];
  let rack = await find(plans.rack.lookupKey);
  if (!rack) {
    const product = await stripe.products.create({ name: plans.rack.name, metadata: { ouch_product: "rack" } });
    rack = await stripe.prices.create({
      product: product.id, currency: plans.currency, unit_amount: plans.rack.unitAmountCents,
      recurring: { interval: "month" }, lookup_key: plans.rack.lookupKey, nickname: "Server rack (USD)",
    });
  }
  let bandwidth = await find(plans.bandwidth.lookupKey);
  if (!bandwidth) {
    const meter = (await stripe.billing.meters.list({ limit: 100 })).data.find((m) => m.event_name === "bandwidth_gb" && m.status === "active");
    if (!meter) throw new ApiError(503, "Stripe meter bandwidth_gb is missing: run npm run seed once");
    const product = await stripe.products.create({ name: plans.bandwidth.name, metadata: { ouch_product: "portal_bandwidth" } });
    bandwidth = await stripe.prices.create({
      product: product.id, currency: plans.currency, billing_scheme: "tiered", tiers_mode: "graduated",
      tiers: plans.bandwidth.tiers.map((t) => ({ up_to: t.upTo ?? "inf", unit_amount_decimal: String(t.centsPerGb) })),
      recurring: { interval: "month", usage_type: "metered", meter: meter.id },
      lookup_key: plans.bandwidth.lookupKey, nickname: "Bandwidth per GB, tiered (USD)",
    });
  }
  return (catalog = { rack, bandwidth });
}

async function newRef() {
  for (;;) {
    const ref = `NB-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
    if (!(await Customer.exists({ ref }))) return ref;
  }
}

// The standard SLA contract, saved once the first payment goes through
async function ensureStandardContract(customer) {
  if (await Contract.exists({ customerId: customer._id })) return;
  const sla = plans.standardSla;
  await Contract.create({
    merchantId: customer.merchantId, customerId: customer._id, customerReference: customer.ref, billingEmail: customer.email,
    plan: "standard", feeCents: customer.racks * plans.rack.unitAmountCents, currency: plans.currency, outcome: "credit",
    billingTiming: "advance", promisedUptime: sla.promisedUptime, ruleType: sla.ruleType, chargesBasis: sla.chargesBasis,
    tiers: sla.tiers, capPercent: sla.capPercent, sourceText: sla.text,
  });
}

// POST /api/portal/checkout: a Checkout session for N racks + metered bandwidth, billed on the 1st of each month
async function startCheckout(userId, racks, origin) {
  const stripe = stripeSvc.getStripe();
  const user = await PortalUser.findById(userId);
  if (!user) throw new ApiError(401, "Please log in");
  let customer = user.customerId ? await Customer.findById(user.customerId) : null;
  if (customer && customer.status === "active") throw new ApiError(409, "You already have racks. Change how many on your account page.");

  const merchant = await nimbusMerchant();
  if (!customer) {
    customer = await Customer.create({
      merchantId: merchant._id, name: user.company, email: user.email, ref: await newRef(),
      kind: "portal", racks, status: "pending_payment", portalUserId: user._id,
    });
    user.customerId = customer._id;
    await user.save();
  } else {
    customer.racks = racks;
    await customer.save();
  }

  if (!customer.stripeCustomerId) {
    // Demo: a test clock per client (named like the seed's, so Reset demo cleans it up) lets Close month bill them
    const clock = await stripe.testHelpers.testClocks.create({ frozen_time: sec(Date.now()) - 60, name: `ouch-demo ${customer.ref}` });
    const sc = await stripe.customers.create({
      name: user.company, email: user.email, test_clock: clock.id,
      metadata: { ouch_ref: customer.ref, ouch_seed: "portal", ouch_portal_user: String(user._id) },
    });
    customer.stripeCustomerId = sc.id;
    await customer.save();
  }

  const { rack, bandwidth } = await portalCatalog();
  const sc = await stripe.customers.retrieve(customer.stripeCustomerId, { expand: ["test_clock"] });
  const now = sc.test_clock?.frozen_time ? sc.test_clock.frozen_time * 1000 : Date.now();
  const d = new Date(now);
  const anchor = sec(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)); // bill on the 1st, first month prorated
  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer: customer.stripeCustomerId,
    customer_update: { address: "auto", name: "auto" },
    billing_address_collection: "required", // export of services from India: the client's address is required
    line_items: [{ price: rack.id, quantity: racks }, { price: bandwidth.id }],
    subscription_data: {
      billing_cycle_anchor: anchor,
      description: "Dedicated server racks and bandwidth (export of services)",
      metadata: { ouch_ref: customer.ref, racks: String(racks) },
    },
    metadata: { ouch_ref: customer.ref, racks: String(racks) },
    success_url: `${origin}/portal/welcome?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/portal/order?cancelled=1`,
  });
  return { url: session.url };
}

// After Checkout (redirect back, or the checkout.session.completed webhook): activate the client. Idempotent.
async function completeCheckout(sessionId) {
  const stripe = stripeSvc.getStripe();
  const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ["subscription"] });
  const customer = await Customer.findOne({ stripeCustomerId: session.customer });
  if (!customer) return { state: "unknown" };
  if (session.status !== "complete") return { state: session.status, customer };
  const sub = session.subscription;
  const rackItem = sub?.items?.data?.find((i) => i.price?.lookup_key === plans.rack.lookupKey);
  customer.status = "active";
  customer.stripeSubscriptionId = sub?.id || customer.stripeSubscriptionId;
  if (rackItem) customer.racks = rackItem.quantity;
  await customer.save();
  await ensureStandardContract(customer);
  stripeSvc.clearChargesCache();
  return { state: "complete", customer };
}

// POST /api/portal/racks: change how many racks (prorated by Stripe); the SLA fee follows
async function changeRacks(customer, racks) {
  if (!customer?.stripeSubscriptionId || customer.status !== "active") throw new ApiError(409, "Buy racks first");
  const stripe = stripeSvc.getStripe();
  const { rack } = await portalCatalog();
  const sub = await stripe.subscriptions.retrieve(customer.stripeSubscriptionId);
  const item = sub.items.data.find((i) => i.price.id === rack.id);
  if (!item) throw new ApiError(409, "Your subscription has no rack item");
  await stripe.subscriptions.update(sub.id, { items: [{ id: item.id, quantity: racks }], proration_behavior: "create_prorations" });
  customer.racks = racks;
  await customer.save();
  await Contract.updateOne({ customerId: customer._id, plan: "standard" }, { feeCents: racks * plans.rack.unitAmountCents });
  stripeSvc.clearChargesCache();
}

module.exports = { portalCatalog, startCheckout, completeCheckout, changeRacks, nimbusMerchant };

// The client portal: sign up, buy racks, and see servers, live bandwidth, the upcoming bill, SLA and invoices.
const bcrypt = require("bcryptjs");
const { PortalUser, Customer, Contract, Incident, Usage } = require("../models");
const { signPortalToken } = require("../middleware/auth");
const portal = require("../services/portal.service");
const stripeSvc = require("../services/stripe.service");
const { creditFor } = require("../services/sla.service");
const plans = require("../config/plans");
const ApiError = require("../utils/ApiError");

const publicUser = (u) => ({ id: u._id, name: u.name, company: u.company, email: u.email });
const thisMonth = () => new Date().toISOString().slice(0, 7);

// Graduated bandwidth cost: [{ gb, centsPerGb, cents }] per tier
function tierBreakdown(gb) {
  let left = gb;
  let from = 0;
  return plans.bandwidth.tiers.map((t) => {
    const size = t.upTo == null ? Infinity : t.upTo - from;
    const inTier = Math.max(0, Math.min(left, size));
    left -= inTier;
    const row = { from, upTo: t.upTo, gb: inTier, centsPerGb: t.centsPerGb, cents: Math.round(inTier * t.centsPerGb) };
    from = t.upTo ?? from;
    return row;
  });
}

// GET /api/portal/plans (public): what a client can buy, and the standard SLA
exports.plans = async (req, res) => {
  res.json({
    currency: plans.currency,
    rack: { name: plans.rack.name, unitAmountCents: plans.rack.unitAmountCents },
    bandwidth: { tiers: plans.bandwidth.tiers },
    maxRacks: plans.maxRacks,
    sla: { promisedUptime: plans.standardSla.promisedUptime, tiers: plans.standardSla.tiers, capPercent: plans.standardSla.capPercent, text: plans.standardSla.text },
  });
};

exports.register = async (req, res) => {
  const { name, company, email, password } = req.body;
  if (await PortalUser.exists({ email })) throw new ApiError(409, "An account with this email already exists. Log in instead.");
  const user = await PortalUser.create({ name, company, email, passwordHash: await bcrypt.hash(password, 10) });
  res.status(201).json({ token: signPortalToken(user), user: publicUser(user) });
};

exports.login = async (req, res) => {
  const { email, password } = req.body;
  const user = await PortalUser.findOne({ email });
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) throw new ApiError(401, "Invalid email or password");
  res.json({ token: signPortalToken(user), user: publicUser(user) });
};

// POST /api/portal/checkout { racks } -> { url } of the Stripe Checkout page
exports.checkout = async (req, res) => {
  const origin = /^https?:\/\/[^/]+$/.test(req.headers.origin || "") ? req.headers.origin : "http://localhost:5173";
  res.json(await portal.startCheckout(req.portalUserId, req.body.racks, origin));
};

// GET /api/portal/checkout/:sessionId -> confirms the payment and activates the account
exports.confirm = async (req, res) => {
  const user = await PortalUser.findById(req.portalUserId);
  const result = await portal.completeCheckout(req.params.sessionId);
  if (result.customer && String(result.customer.portalUserId) !== String(user?._id)) throw new ApiError(404, "Checkout not found");
  res.json({ state: result.state });
};

// POST /api/portal/racks { racks }
exports.racks = async (req, res) => {
  const user = await PortalUser.findById(req.portalUserId);
  const customer = user?.customerId ? await Customer.findById(user.customerId) : null;
  await portal.changeRacks(customer, req.body.racks);
  res.json({ racks: customer.racks });
};

// GET /api/portal/me -> everything the account page shows
exports.me = async (req, res) => {
  const user = await PortalUser.findById(req.portalUserId);
  if (!user) throw new ApiError(401, "Please log in");
  let customer = user.customerId ? await Customer.findById(user.customerId) : null;
  if (user.customerId && !customer) {
    // The demo was reset: the old customer is gone, so the client can buy again
    user.customerId = null;
    await user.save();
  }
  const out = { user: publicUser(user), customer: null };
  if (!customer) return res.json(out);
  out.customer = { ref: customer.ref, racks: customer.racks, status: customer.status, name: customer.name };
  if (customer.status !== "active") return res.json(out);

  const month = thisMonth();
  const [contract, usage, openIncident] = await Promise.all([
    Contract.findOne({ customerId: customer._id }).populate("customerId", "name ref stripeCustomerId"),
    Usage.findOne({ customerId: customer._id, month }).lean(),
    Incident.findOne({ customerId: customer._id, open: true }).lean(),
  ]);
  const gb = usage?.gb || 0;
  out.month = month;
  out.server = { down: Boolean(openIncident), since: openIncident?.startedAt || null };
  out.usage = { gb, lastAt: usage?.lastAt || null, tiers: tierBreakdown(gb), cents: tierBreakdown(gb).reduce((s, t) => s + t.cents, 0) };

  if (contract) {
    const c = await creditFor(contract, month);
    out.sla = {
      promisedUptime: c.promisedUptime, uptimePercent: c.uptimePercent, downtimeMinutes: c.downtimeMinutes,
      creditCents: c.amountCents, discountPercent: c.discountPercent, status: c.status, ongoing: c.ongoingIncident,
      tiers: contract.tiers, capPercent: contract.capPercent,
      incidents: c.incidents.map((i) => ({ startedAt: i.startedAt, endedAt: i.endedAt, minutes: i.chargeableMinutes, ongoing: i.ongoing })),
      approvals: c.approvals.map((a) => ({ amountCents: a.amountCents, approvedAt: a.approvedAt, state: a.stripe?.paidAt ? "paid" : a.stripe?.appliedAt ? "on invoice" : "on next invoice" })),
    };
  }

  try {
    const stripe = stripeSvc.getStripe();
    const preview = await stripe.invoices.createPreview({ customer: customer.stripeCustomerId, subscription: customer.stripeSubscriptionId });
    out.upcoming = {
      totalCents: preview.total,
      date: preview.next_payment_attempt || preview.period_end,
      lines: preview.lines.data.map((l) => ({ description: l.description, amountCents: l.amount, period: l.period })),
    };
    const { data } = await stripe.invoices.list({ customer: customer.stripeCustomerId, limit: 12 });
    out.invoices = data.map((i) => ({
      number: i.number, status: i.status, totalCents: i.total, created: i.created, hostedInvoiceUrl: i.hosted_invoice_url,
    }));
  } catch (err) {
    out.stripeError = err.message;
  }
  res.json(out);
};

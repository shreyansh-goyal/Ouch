const crypto = require("crypto");
const { simulatorKey } = require("../config/env");
const { handleEvent, syncStates } = require("../services/incident.service");
const ApiError = require("../utils/ApiError");

// The simulator proves itself with a shared secret in the x-simulator-key header
exports.requireSimulatorKey = (req, res, next) => {
  if (!simulatorKey) return next(new ApiError(503, "Events are disabled: set SIMULATOR_KEY in the backend .env"));
  const given = Buffer.from(String(req.get("x-simulator-key") || ""));
  const expected = Buffer.from(simulatorKey);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    return next(new ApiError(401, "Invalid simulator key"));
  }
  next();
};

// POST /api/events  { eventId, ref, status: "down" | "up" }
exports.receive = async (req, res) => {
  const out = await handleEvent(req.body);
  res.status(out.result === "unknown_customer" ? 422 : 200).json(out);
};

// POST /api/events/sync  { states: [{ ref, status }] }
exports.sync = async (req, res) => {
  res.json({ results: await syncStates(req.body.states) });
};

// GET /api/events/servers -> every active customer's server, for the simulator's control room
exports.servers = async (req, res) => {
  const { Customer, Incident, Usage } = require("../models");
  const month = new Date().toISOString().slice(0, 7);
  const customers = await Customer.find({ ref: { $nin: [null, ""] }, status: { $ne: "pending_payment" } }).sort({ kind: 1, name: 1 }).lean();
  const { uptimeFor } = require("../services/sla.service");
  const { demo } = require("../config/env");
  const [open, usage, uptime] = await Promise.all([
    Incident.find({ open: true }, "customerId startedAt").lean(),
    Usage.find({ month, customerId: { $in: customers.map((c) => c._id) } }).lean(),
    Promise.all(customers.map((c) => uptimeFor(c._id, month, 100))),
  ]);
  const openBy = new Map(open.map((i) => [String(i.customerId), i.startedAt]));
  const gb = new Map(usage.map((u) => [String(u.customerId), u.gb]));
  res.json(
    customers.map((c, n) => ({
      ref: c.ref, name: c.name, kind: c.kind || "contract", racks: c.racks || 1,
      down: openBy.has(String(c._id)), downSince: openBy.get(String(c._id)) || null,
      monthGb: gb.get(String(c._id)) || 0, billed: Boolean(c.stripeCustomerId),
      // This month's downtime as Ouch counts it (live outages run at the demo time scale), before any contract exclusions
      downtimeMinutes: uptime[n].downtimeMinutes, uptimePercent: uptime[n].uptimePercent,
      incidents: uptime[n].incidents.length, timeScale: demo.timeScale,
    }))
  );
};

// POST /api/events/usage { reports: [{ ref, gb }] } -> bandwidth since the last report, sent to Stripe's meter
// (as the datacenter's metering would) and added to the month's running total for live screens.
// A customer on a Stripe test clock lives at the clock's time: Stripe rejects usage stamped after it.
// So usage is stamped at the clock's "now" (cached briefly), else the real time.
const clockCache = new Map();
async function usageTime(stripe, stripeCustomerId) {
  const hit = clockCache.get(stripeCustomerId);
  if (hit && Date.now() - hit.at < 15000) return hit.ts;
  const sc = await stripe.customers.retrieve(stripeCustomerId, { expand: ["test_clock"] });
  const real = Math.floor(Date.now() / 1000);
  const ts = sc.test_clock?.frozen_time ? Math.min(real, sc.test_clock.frozen_time) : real;
  clockCache.set(stripeCustomerId, { at: Date.now(), ts });
  return ts;
}

exports.usage = async (req, res) => {
  const { Customer, Usage } = require("../models");
  const stripe = require("../services/stripe.service").getStripe();
  const now = new Date();
  const results = [];
  for (const { ref, gb } of req.body.reports) {
    const customer = await Customer.findOne({ ref, status: { $ne: "pending_payment" } }).lean();
    if (!customer || !customer.stripeCustomerId) {
      results.push({ ref, ok: false, error: "unknown or unbilled customer" });
      continue;
    }
    try {
      const ts = await usageTime(stripe, customer.stripeCustomerId);
      const month = new Date(ts * 1000).toISOString().slice(0, 7); // the billing month the usage lands in
      await stripe.billing.meterEvents.create({
        event_name: "bandwidth_gb",
        timestamp: ts,
        identifier: `usage-${ref}-${crypto.randomUUID()}`,
        payload: { stripe_customer_id: customer.stripeCustomerId, value: String(gb) },
      });
      const u = await Usage.findOneAndUpdate(
        { customerId: customer._id, month },
        { $inc: { gb }, $set: { lastAt: now } },
        { upsert: true, returnDocument: "after" }
      );
      results.push({ ref, ok: true, monthGb: u.gb });
    } catch (err) {
      results.push({ ref, ok: false, error: err.message });
    }
  }
  res.json({ results });
};

// POST /api/events/outage { ref, minutes } -> a finished outage of exactly that length, ending a minute ago
// (the control room's quick outage buttons, so a long outage doesn't take real hours)
exports.outage = async (req, res) => {
  const { Customer, Incident } = require("../models");
  const ApiError = require("../utils/ApiError");
  const { ref, minutes } = req.body;
  const customer = await Customer.findOne({ ref, status: { $ne: "pending_payment" } });
  if (!customer) throw new ApiError(404, `Unknown server ${ref}`);
  if (await Incident.exists({ customerId: customer._id, open: true })) {
    throw new ApiError(409, `${customer.name} is down right now. Bring it back up first.`);
  }
  const endedAt = new Date(Date.now() - 60 * 1000);
  const startedAt = new Date(endedAt.getTime() - minutes * 60 * 1000);
  const incident = await Incident.create({
    merchantId: customer.merchantId, customerId: customer._id, startedAt, endedAt, open: false,
    source: "preset", note: `${minutes}-minute outage from the control room`,
  });
  res.status(201).json({ ok: true, incidentId: incident._id, minutes });
};

// POST /api/events/speed { timeScale } -> how fast live outages count (1 real minute = timeScale minutes).
// Set from the control room; also applies to outages in progress, so a running outage speeds up at once.
exports.speed = async (req, res) => {
  const { Incident } = require("../models");
  const { demo } = require("../config/env");
  demo.timeScale = req.body.timeScale;
  await Incident.updateMany({ open: true, source: "monitor" }, { timeScale: demo.timeScale });
  res.json({ timeScale: demo.timeScale });
};

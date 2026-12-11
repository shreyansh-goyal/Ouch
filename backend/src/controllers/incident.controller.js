const { Customer, Incident } = require("../models");
const { demo } = require("../config/env");

// GET /api/incidents -> live state of each customer's server + the latest incidents
exports.list = async (req, res) => {
  const [customers, incidents] = await Promise.all([
    Customer.find({ merchantId: req.merchantId }).sort({ name: 1 }).lean(),
    Incident.find({ merchantId: req.merchantId }).sort({ startedAt: -1 }).limit(50).populate("customerId", "name ref").lean(),
  ]);
  const down = new Set(incidents.filter((i) => i.open).map((i) => String(i.customerId?._id)));
  res.json({
    timeScale: demo.timeScale,
    servers: customers.map((c) => ({ customerId: c._id, name: c.name, ref: c.ref || null, down: down.has(String(c._id)) })),
    incidents: incidents.map((i) => ({
      id: i._id,
      customer: i.customerId,
      startedAt: i.startedAt,
      endedAt: i.endedAt,
      ongoing: i.open,
      source: i.source || "monitor",
    })),
  });
};

// POST /api/incidents/preset { customerId, minutes }  (judge control)
// Creates a finished outage of exactly that length, ending a minute ago, so nobody waits for it.
// Preset outages are counted as is (no demo speed-up).
exports.preset = async (req, res) => {
  const ApiError = require("../utils/ApiError");
  const { customerId, minutes } = req.body;
  const customer = await Customer.findOne({ _id: customerId, merchantId: req.merchantId });
  if (!customer) throw new ApiError(404, "Customer not found");
  if (await Incident.exists({ customerId: customer._id, open: true })) {
    throw new ApiError(409, `${customer.name}'s server is down right now. Wait until it is back up.`);
  }
  const endedAt = new Date(Date.now() - 60 * 1000);
  const startedAt = new Date(endedAt.getTime() - minutes * 60 * 1000);
  const incident = await Incident.create({
    merchantId: req.merchantId, customerId: customer._id, startedAt, endedAt, open: false,
    source: "preset", note: `Preset ${minutes}-minute outage`,
  });
  res.status(201).json(incident);
};

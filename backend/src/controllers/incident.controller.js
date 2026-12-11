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
    })),
  });
};

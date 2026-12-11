const { Customer, Incident, Event } = require("../models");
const { demo } = require("../config/env");

const isDuplicateKey = (err) => err && err.code === 11000;

// Apply one state to one customer: "down" opens an incident, "up" closes the open one.
// Safe to call repeatedly with the same state (that's how sync fixes missed events).
async function applyState(customer, status, at) {
  if (status === "down") {
    try {
      await Incident.create({ merchantId: customer.merchantId, customerId: customer._id, startedAt: at, timeScale: demo.timeScale });
      return "opened";
    } catch (err) {
      if (isDuplicateKey(err)) return "already_down"; // an incident is already open
      throw err;
    }
  }
  const closed = await Incident.findOneAndUpdate(
    { customerId: customer._id, open: true },
    { open: false, endedAt: at },
    { returnDocument: "after" }
  );
  return closed ? "closed" : "already_up";
}

// One event from the simulator. Repeated eventIds are ignored.
async function handleEvent({ eventId, ref, status }) {
  const now = new Date();
  try {
    await Event.create({ eventId, ref, status, receivedAt: now });
  } catch (err) {
    if (isDuplicateKey(err)) return { result: "duplicate" };
    throw err;
  }
  const customer = await Customer.findOne({ ref });
  const result = customer ? await applyState(customer, status, now) : "unknown_customer";
  await Event.updateOne({ eventId }, { result });
  return { result, customer: customer ? customer.name : null };
}

// Full state from the simulator: bring every known customer in line with it.
async function syncStates(states) {
  const now = new Date();
  const customers = await Customer.find({ ref: { $in: states.map((s) => s.ref) } });
  const byRef = new Map(customers.map((c) => [c.ref, c]));
  const results = [];
  for (const { ref, status } of states) {
    const customer = byRef.get(ref);
    results.push({ ref, result: customer ? await applyState(customer, status, now) : "unknown_customer" });
  }
  return results;
}

module.exports = { handleEvent, syncStates };

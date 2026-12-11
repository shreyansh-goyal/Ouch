const { Schema, model } = require("mongoose");

// A period when a customer's server was down: opened by a "down" event, closed by an "up" event.
const schema = new Schema(
  {
    merchantId: { type: Schema.Types.ObjectId, ref: "Merchant", required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: "Customer", required: true },
    startedAt: { type: Date, required: true },
    endedAt: { type: Date, default: null },
    open: { type: Boolean, default: true },
    // monitor = from live DOWN/UP events (demo time scale applies);
    // preset / seed = a finished incident of exact length (counted as is)
    source: { type: String, enum: ["monitor", "preset", "seed"], default: "monitor" },
    note: String, // e.g. why a seeded incident exists
    // Demo speed for a monitor incident (1 real minute counts as this many), set from the control room
    timeScale: { type: Number, default: null },
  },
  { timestamps: true }
);
schema.index({ customerId: 1, startedAt: 1 });
// At most one open incident per customer, even if two "down" events arrive at once
schema.index({ customerId: 1 }, { unique: true, partialFilterExpression: { open: true } });

module.exports = model("Incident", schema);

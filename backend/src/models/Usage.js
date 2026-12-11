const { Schema, model } = require("mongoose");

// Bandwidth reported for a customer in a month, as Ouch sent it to Stripe (meter bandwidth_gb).
// Stripe is the source of truth for billing; this running total is for live screens.
const schema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: "Customer", required: true },
    month: { type: String, required: true }, // "2026-12"
    gb: { type: Number, default: 0 },
    lastAt: Date,
  },
  { versionKey: false }
);
schema.index({ customerId: 1, month: 1 }, { unique: true });

module.exports = model("Usage", schema);

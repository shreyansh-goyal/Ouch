const { Schema, model } = require("mongoose");

const id = (ref) => ({ type: Schema.Types.ObjectId, ref, required: true });

// A client's SLA rule set. One contract per customer.
//  tiered_percent: tiers [{ maxUptime: 99.9, inclusive: false, discountPercent: 10 }]
//    -> uptime below 99.9% gives 10% of the month's charges back
//  per_hour: perHour { percent: 5, maxPercent: 50 } -> 5% per full hour down, at most 50%
//  chargesBasis says whether the % applies to the base fee only or base + usage (bandwidth).
const schema = new Schema(
  {
    merchantId: { ...id("Merchant"), index: true },
    customerId: id("Customer"),
    feeCents: { type: Number, required: true },
    currency: { type: String, default: "usd" },
    promisedUptime: Number, // optional for per_hour contracts
    // How the credit is worked out (see services/calculation.js)
    ruleType: { type: String, enum: ["tiered_percent", "per_hour"], default: "tiered_percent" },
    tiers: [{ _id: false, maxUptime: Number, inclusive: { type: Boolean, default: true }, discountPercent: Number }],
    perHour: { _id: false, percent: Number, maxPercent: Number }, // per_hour: % per full hour down, up to maxPercent
    chargesBasis: { type: String, enum: ["base", "base_and_usage"], default: "base" }, // what the % applies to
    capPercent: { type: Number, default: null }, // contract-wide cap on the credit %
    exclusions: {
      _id: false,
      // weekly maintenance windows, e.g. { day: "sunday", start: "02:00", end: "04:00", timeZone: "UTC" }
      windows: [{ _id: false, day: String, start: String, end: String, timeZone: { type: String, default: "UTC" } }],
      minOutageMinutes: { type: Number, default: 0 }, // shorter outages don't count
    },
    outcome: { type: String, enum: ["refund", "credit"], default: "credit" }, // refund to card vs credit on next bill
    billingTiming: { type: String, enum: ["advance", "arrears", "unspecified"], default: "unspecified" },
    sourceText: String, // original contract text, when created through the contract agent
    customerReference: String, // reference written in the contract, e.g. "NW-001"
    billingEmail: String,
    plan: { type: String, enum: ["custom", "standard"], default: "custom" }, // standard = the portal SLA
    notes: [String], // clauses Ouch can't run, kept for people (answered question cards)
  },
  { timestamps: true }
);
schema.index({ customerId: 1 }, { unique: true });

module.exports = model("Contract", schema);

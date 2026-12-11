const { Schema, model } = require("mongoose");

const id = (ref) => ({ type: Schema.Types.ObjectId, ref, required: true });

// Promised uptime + discount tiers. One contract per customer.
// Example: promisedUptime 99.9, tiers [{ maxUptime: 99.9, inclusive: false, discountPercent: 10 }]
//  -> if monthly uptime is below 99.9%, the customer gets 10% of the monthly fee back.
const schema = new Schema(
  {
    merchantId: { ...id("Merchant"), index: true },
    customerId: id("Customer"),
    feeCents: { type: Number, required: true },
    currency: { type: String, default: "usd" },
    promisedUptime: { type: Number, required: true },
    tiers: [{ _id: false, maxUptime: Number, inclusive: { type: Boolean, default: true }, discountPercent: Number }],
    outcome: { type: String, enum: ["refund", "credit"], default: "credit" }, // refund to card vs credit on next bill
    billingTiming: { type: String, enum: ["advance", "arrears", "unspecified"], default: "unspecified" },
    sourceText: String, // original contract text, when created through the contract agent
    customerReference: String, // reference written in the contract, e.g. "NW-001"
    billingEmail: String,
  },
  { timestamps: true }
);
schema.index({ customerId: 1 }, { unique: true });

module.exports = model("Contract", schema);

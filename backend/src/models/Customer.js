const { Schema, model } = require("mongoose");

// One of your datacenter's customers.
// ref ties everything together: the simulator sends events by ref, contracts state it,
// and the Stripe customer carries it as metadata ouch_ref.
const schema = new Schema(
  {
    merchantId: { type: Schema.Types.ObjectId, ref: "Merchant", required: true, index: true },
    name: { type: String, required: true },
    email: String,
    ref: { type: String, trim: true }, // e.g. "NW-001"
    stripeCustomerId: String, // filled in the first time the customer is matched in Stripe
  },
  { timestamps: true }
);
schema.index({ ref: 1 }, { unique: true, sparse: true });

module.exports = model("Customer", schema);

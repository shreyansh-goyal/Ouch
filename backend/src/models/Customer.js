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
    // contract = an enterprise client with its own signed SLA (contract agent);
    // portal = signed up and bought racks in the self-serve portal (standard SLA)
    kind: { type: String, enum: ["contract", "portal"], default: "contract" },
    racks: { type: Number, default: 1 },
    status: { type: String, enum: ["pending_payment", "active"], default: "active" },
    stripeSubscriptionId: String,
    portalUserId: { type: Schema.Types.ObjectId, ref: "PortalUser", default: null },
  },
  { timestamps: true }
);
schema.index({ ref: 1 }, { unique: true, sparse: true });

module.exports = model("Customer", schema);

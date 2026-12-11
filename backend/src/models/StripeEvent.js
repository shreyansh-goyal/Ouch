const { Schema, model } = require("mongoose");

// Stripe webhook events already handled, so a repeated delivery is ignored
module.exports = model(
  "StripeEvent",
  new Schema(
    {
      eventId: { type: String, required: true, unique: true },
      type: String,
      receivedAt: { type: Date, default: Date.now },
    },
    { versionKey: false }
  )
);

const { Schema, model } = require("mongoose");

// Your paying customers (Ouch plan holders)
module.exports = model(
  "Merchant",
  new Schema(
    {
      name: { type: String, required: true },
      email: { type: String, required: true, unique: true, lowercase: true },
      passwordHash: { type: String, required: true },
      planStatus: { type: String, enum: ["active", "inactive"], default: "active" },
    },
    { timestamps: true }
  )
);

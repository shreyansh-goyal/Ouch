const { Schema, model } = require("mongoose");

// A client's login to the self-serve portal (buy racks, see usage, bills and SLA credits).
// The billing side is the linked Customer (created at the first checkout).
module.exports = model(
  "PortalUser",
  new Schema(
    {
      name: { type: String, required: true },
      company: { type: String, required: true },
      email: { type: String, required: true, unique: true, lowercase: true },
      passwordHash: { type: String, required: true },
      customerId: { type: Schema.Types.ObjectId, ref: "Customer", default: null },
    },
    { timestamps: true }
  )
);

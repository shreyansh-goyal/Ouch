const { Schema, model } = require("mongoose");

// Every event received from the simulator, kept as evidence and to ignore repeats.
module.exports = model(
  "Event",
  new Schema(
    {
      eventId: { type: String, required: true, unique: true },
      ref: String,
      status: { type: String, enum: ["down", "up"] },
      result: String, // opened | closed | already_down | already_up | unknown_customer
      receivedAt: { type: Date, default: Date.now },
    },
    { versionKey: false }
  )
);

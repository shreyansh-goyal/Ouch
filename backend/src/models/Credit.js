const { Schema, model } = require("mongoose");

// One approval of an SLA credit, with a snapshot of the calculation at that moment
// and the Stripe credit note created for it.
// A month can have several approvals: if more downtime pushes the customer into a bigger tier
// after an approval, the next approval credits only the difference (owedTotal - alreadyCredited).
// Unapproved amounts are computed live and not stored.
const schema = new Schema(
  {
    merchantId: { type: Schema.Types.ObjectId, ref: "Merchant", required: true, index: true },
    contractId: { type: Schema.Types.ObjectId, ref: "Contract", required: true },
    month: { type: String, required: true }, // "2026-12"
    sequence: { type: Number, default: 1 }, // 1st, 2nd, ... approval for this contract and month
    amountCents: Number, // what this approval credited (the difference)
    owedTotalCents: Number, // what the whole month owed at this approval
    alreadyCreditedCents: Number, // what earlier approvals had credited
    calculation: Schema.Types.Mixed,
    status: { type: String, default: "approved" },
    approvedAt: Date,
    stripe: {
      customerId: String,
      invoiceId: String,
      creditNoteId: String,
      creditNoteNumber: String,
      mode: String, // credit_amount | refund_amount | out_of_band_amount
    },
  },
  { timestamps: true }
);
// Two people approving at once can't both create approval number N
schema.index({ contractId: 1, month: 1, sequence: 1 }, { unique: true });

// Credits from before amountCents existed stored it only in the calculation
schema.statics.creditedCents = (credit) => credit.amountCents ?? credit.calculation?.amountCents ?? 0;

module.exports = model("Credit", schema);

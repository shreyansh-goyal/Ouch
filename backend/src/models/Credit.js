const { Schema, model } = require("mongoose");

// One approval of an SLA credit, with a snapshot of the calculation at that moment, who approved it,
// and the Stripe invoice item it created (a negative line that lands on the client's next invoice).
// Older approvals (v1) created a credit note instead.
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
    approvedBy: { _id: false, merchantId: Schema.Types.ObjectId, name: String, email: String },
    stripe: {
      customerId: String,
      invoiceItemId: String, // the negative pending invoice item (v2)
      invoiceId: String, // the invoice it landed on (set by the invoice.finalized / invoice.paid webhook)
      invoiceNumber: String,
      invoiceStatus: String, // draft | open | paid
      hostedInvoiceUrl: String,
      appliedAt: Date, // invoice finalized with the credit on it
      paidAt: Date, // that invoice was paid
      creditNoteId: String,
      creditNoteNumber: String,
      mode: String, // invoice_item (v2) | credit_amount | refund_amount | out_of_band_amount (v1 credit notes)
    },
  },
  { timestamps: true }
);
// Two people approving at once can't both create approval number N
schema.index({ contractId: 1, month: 1, sequence: 1 }, { unique: true });

// Credits from before amountCents existed stored it only in the calculation
schema.statics.creditedCents = (credit) => credit.amountCents ?? credit.calculation?.amountCents ?? 0;

module.exports = model("Credit", schema);

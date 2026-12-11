// Keeps each approved credit in step with the Stripe invoice it landed on.
// Called by the Stripe webhook (invoice.finalized / invoice.paid) and, as a fallback, by Close month
// after the test clocks advance, so the receipt shows even if a webhook is late or the CLI isn't running.
const { Credit } = require("../models");

// The invoice item id behind an invoice line (newer API: parent.invoice_item_details; older: invoice_item)
const itemIdOf = (line) =>
  line.parent?.invoice_item_details?.invoice_item || (line.type === "invoiceitem" ? line.invoice_item : null) || null;

async function syncInvoice(invoice) {
  if (!invoice || !invoice.id || invoice.id.startsWith("upcoming")) return 0;
  const lines = invoice.lines?.data || [];
  const itemIds = lines.filter((l) => l.metadata?.ouch_sla_credit === "true" || itemIdOf(l)).map(itemIdOf).filter(Boolean);
  if (!itemIds.length) return 0;

  const paidAt = invoice.status === "paid" ? new Date((invoice.status_transitions?.paid_at || Date.now() / 1000) * 1000) : null;
  const finalizedAt = invoice.status_transitions?.finalized_at ? new Date(invoice.status_transitions.finalized_at * 1000) : null;
  const set = {
    "stripe.invoiceId": invoice.id,
    "stripe.invoiceNumber": invoice.number || null,
    "stripe.invoiceStatus": invoice.status,
    "stripe.hostedInvoiceUrl": invoice.hosted_invoice_url || null,
  };
  if (invoice.status !== "draft") set["stripe.appliedAt"] = finalizedAt || new Date();
  if (paidAt) set["stripe.paidAt"] = paidAt;

  const r = await Credit.updateMany({ "stripe.invoiceItemId": { $in: itemIds } }, { $set: set });
  return r.modifiedCount;
}

module.exports = { syncInvoice };

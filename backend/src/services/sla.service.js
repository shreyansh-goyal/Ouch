const { Incident, Credit, Customer } = require("../models");
const { monthRange } = require("../utils/month");
const { demo } = require("../config/env");
const { calculate } = require("./calculation");
const stripeSvc = require("./stripe.service");

// A customer's incidents that touch the month, oldest first
function incidentsFor(customerId, range) {
  return Incident.find({
    customerId,
    startedAt: { $lt: range.end },
    $or: [{ endedAt: null }, { endedAt: { $gt: range.start } }],
  })
    .sort({ startedAt: 1 })
    .lean();
}

// What the credit is a percentage of: read from Stripe (the invoice that settles the month),
// falling back to the contract's base fee when Stripe has no such invoice or can't be reached.
async function chargesFor(contract, range, { fresh = false } = {}) {
  const fallback = (why) => ({ baseCents: contract.feeCents, usageCents: 0, usageQuantity: null, source: `contract fee (${why})` });
  const cust = contract.customerId && contract.customerId.stripeCustomerId !== undefined
    ? contract.customerId
    : await Customer.findById(contract.customerId._id || contract.customerId, "stripeCustomerId").lean();
  if (!cust || !cust.stripeCustomerId) return fallback("not linked to Stripe");
  try {
    const c = await stripeSvc.chargesForMonth(cust.stripeCustomerId, range, { fresh });
    if (!c) return fallback("no Stripe invoice covers this month");
    if (c.currency && contract.currency && c.currency !== contract.currency) return fallback(`Stripe bills in ${c.currency.toUpperCase()}`);
    return c;
  } catch (err) {
    return fallback(`Stripe unavailable: ${err.message}`);
  }
}

// Apply the contract rules to one month. Returns every step so the UI can show it.
// fresh: read charges from Stripe now instead of the 60-second cache (used when approving).
async function computeCredit(contract, month, { fresh = false } = {}) {
  const range = monthRange(month);
  const now = new Date();
  const [incidents, charges] = await Promise.all([
    incidentsFor(contract.customerId._id || contract.customerId, range),
    chargesFor(contract, range, { fresh }),
  ]);
  const result = calculate({ contract, incidents, range, now, charges, timeScale: demo.timeScale });
  return {
    month,
    periodComplete: now >= range.end,
    timeScale: demo.timeScale,
    outcome: contract.outcome || "credit",
    exclusionRules: contract.exclusions || null,
    hostedInvoiceUrl: charges.hostedInvoiceUrl || null,
    invoice: charges.invoice || null, // the Stripe invoice that settles this month (upcoming until Close month)
    ...result,
  };
}

// Earlier approvals for this contract and month, oldest first
async function approvalsFor(contractId, month) {
  return Credit.find({ contractId, month }).sort({ sequence: 1, approvedAt: 1 }).lean();
}

// The month is always recalculated live, then compared with what's already been credited.
//   pending          nothing approved yet
//   additional_owed  approved before, but more downtime raised what's owed: the difference is due
//   approved         everything owed so far has been credited
async function creditFor(contract, month) {
  const calc = await computeCredit(contract, month);
  const approvals = await approvalsFor(contract._id, month);
  const creditedCents = approvals.reduce((s, a) => s + Credit.creditedCents(a), 0);
  const remainingCents = Math.max(0, calc.amountCents - creditedCents);
  const status = approvals.length === 0 ? "pending" : remainingCents > 0 ? "additional_owed" : "approved";
  const last = approvals[approvals.length - 1];
  return {
    status,
    ...calc,
    creditedCents,
    remainingCents: approvals.length === 0 ? calc.amountCents : remainingCents,
    approvedAt: last ? last.approvedAt : null,
    approvals: approvals.map((a, i) => ({
      sequence: a.sequence ?? i + 1,
      approvedAt: a.approvedAt,
      amountCents: Credit.creditedCents(a),
      owedTotalCents: a.owedTotalCents ?? a.calculation?.amountCents ?? 0,
      uptimePercent: a.calculation?.uptimePercent,
      discountPercent: a.calculation?.discountPercent,
      approvedBy: a.approvedBy || null,
      stripe: a.stripe || null,
    })),
  };
}

// Uptime only, for customers without an SLA (portal clients): same downtime rules, no credit
async function uptimeFor(customerId, month, target) {
  const range = monthRange(month);
  const incidents = await incidentsFor(customerId, range);
  const contract = { ruleType: "tiered_percent", promisedUptime: target, tiers: [], chargesBasis: "base", feeCents: 0, exclusions: {} };
  const charges = { baseCents: 0, usageCents: 0, usageQuantity: null, source: "none" };
  return calculate({ contract, incidents, range, now: new Date(), charges, timeScale: demo.timeScale });
}

module.exports = { computeCredit, creditFor, approvalsFor, uptimeFor };

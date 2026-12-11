const { Incident, Credit } = require("../models");
const { monthRange } = require("../utils/month");
const { demo } = require("../config/env");

const round = (n, d = 3) => Math.round(n * 10 ** d) / 10 ** d;
const MIN = 60 * 1000;

// Downtime of one customer in a month, from incidents (exact start/end times).
// Incidents are clipped to the month; an open incident counts up to now.
// demo.timeScale multiplies real durations (60 = one real minute counts as an hour).
async function getDowntime(customerId, range, now = new Date()) {
  const incidents = await Incident.find({
    customerId,
    startedAt: { $lt: range.end },
    $or: [{ endedAt: null }, { endedAt: { $gt: range.start } }],
  })
    .sort({ startedAt: 1 })
    .lean();

  const monthMinutes = (range.end - range.start) / MIN;
  const list = incidents.map((i) => {
    const from = Math.max(i.startedAt.getTime(), range.start.getTime());
    const to = Math.min((i.endedAt || now).getTime(), range.end.getTime(), now.getTime());
    const realMinutes = Math.max(0, to - from) / MIN;
    return {
      id: i._id,
      startedAt: i.startedAt,
      endedAt: i.endedAt,
      ongoing: !i.endedAt,
      realMinutes: round(realMinutes, 2),
      source: i.source || "monitor",
      // Only live monitor incidents are sped up for the demo; preset and seeded ones have exact lengths
      countedMinutes: round(realMinutes * ((i.source || "monitor") === "monitor" ? demo.timeScale : 1), 2),
    };
  });

  const downtimeMinutes = Math.min(monthMinutes, list.reduce((s, i) => s + i.countedMinutes, 0));
  return {
    monthMinutes,
    downtimeMinutes: round(downtimeMinutes, 2),
    uptimePercent: round(((monthMinutes - downtimeMinutes) / monthMinutes) * 100),
    incidents: list,
    ongoing: list.some((i) => i.ongoing),
  };
}

// Apply the contract rules to one month. Returns every step so the UI can show it.
async function computeCredit(contract, month) {
  const range = monthRange(month);
  const d = await getDowntime(contract.customerId._id || contract.customerId, range);

  // The matching tier with the biggest discount. Inclusive tiers match "at or below", others strictly "below".
  const matches = (t) => (t.inclusive === false ? d.uptimePercent < t.maxUptime : d.uptimePercent <= t.maxUptime);
  const matchedTier = contract.tiers.filter(matches).sort((a, b) => b.discountPercent - a.discountPercent)[0] || null;

  const discountPercent = matchedTier ? matchedTier.discountPercent : 0;
  const amountCents = Math.round((contract.feeCents * discountPercent) / 100);
  const periodComplete = new Date() >= range.end;

  return {
    month,
    periodComplete,
    timeScale: demo.timeScale,
    promisedUptime: contract.promisedUptime,
    slaBreached: d.uptimePercent < contract.promisedUptime,
    monthMinutes: d.monthMinutes,
    downtimeMinutes: d.downtimeMinutes,
    uptimePercent: d.uptimePercent,
    incidents: d.incidents,
    ongoingIncident: d.ongoing,
    matchedTier: matchedTier
      ? { maxUptime: matchedTier.maxUptime, inclusive: matchedTier.inclusive !== false, discountPercent: matchedTier.discountPercent }
      : null,
    outcome: contract.outcome || "credit",
    feeCents: contract.feeCents,
    discountPercent,
    amountCents,
    currency: contract.currency,
    formula:
      `uptime = (${d.monthMinutes} - ${d.downtimeMinutes}) / ${d.monthMinutes} x 100 = ${d.uptimePercent}%; ` +
      `credit = fee ${contract.feeCents} x ${discountPercent}% = ${amountCents}`,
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
      stripe: a.stripe || null,
    })),
  };
}

module.exports = { getDowntime, computeCredit, creditFor, approvalsFor };

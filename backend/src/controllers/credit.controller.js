const { Contract, Credit, Customer } = require("../models");
const { computeCredit, creditFor, approvalsFor } = require("../services/sla.service");
const stripeSvc = require("../services/stripe.service");
const { monthRange } = require("../utils/month");
const { demo } = require("../config/env");
const ApiError = require("../utils/ApiError");

function requireMonth(month) {
  if (!monthRange(month)) throw new ApiError(400, "month must be YYYY-MM");
  return month;
}

async function ownedContract(req) {
  const contract = await Contract.findOne({ _id: req.params.id, merchantId: req.merchantId }).populate(
    "customerId",
    "name email ref stripeCustomerId"
  );
  if (!contract) throw new ApiError(404, "Contract not found");
  return contract;
}

// GET /api/credits?month=2026-12 -> every contract for that month
exports.listForMonth = async (req, res) => {
  const month = requireMonth(req.query.month);
  const contracts = await Contract.find({ merchantId: req.merchantId }).populate("customerId", "name email ref stripeCustomerId");
  const out = [];
  for (const c of contracts) {
    out.push({ contractId: c._id, customer: c.customerId, ...(await creditFor(c, month)) });
  }
  res.json(out);
};

// GET /api/contracts/:id/credits/:month
exports.getOne = async (req, res) => {
  const month = requireMonth(req.params.month);
  const contract = await ownedContract(req);
  res.json({
    contractId: contract._id,
    customer: contract.customerId,
    allowEarlyApproval: demo.allowEarlyApproval,
    ...(await creditFor(contract, month)),
  });
};

// POST /api/contracts/:id/credits/:month/approve  (the Approve button)
// Credits what is owed now minus what earlier approvals already credited, as a new Stripe credit note,
// then saves a snapshot. So if more downtime moves the customer into a bigger tier after an approval,
// approving again pays only the difference (e.g. 25% owed - 10% already credited = 15%).
exports.approve = async (req, res) => {
  const month = requireMonth(req.params.month);
  const contract = await ownedContract(req);

  const calc = await computeCredit(contract, month, { fresh: true });
  if (!calc.periodComplete && !demo.allowEarlyApproval) throw new ApiError(400, "Month is not over yet");
  if (calc.ongoingIncident) throw new ApiError(400, "The server is still down. Approve after the incident is closed.");

  const prior = await approvalsFor(contract._id, month);
  const alreadyCredited = prior.reduce((s, a) => s + Credit.creditedCents(a), 0);
  const dueCents = calc.amountCents - alreadyCredited;
  const fmt = (c) => `${(c / 100).toFixed(2)} ${contract.currency.toUpperCase()}`;
  if (prior.length > 0 && dueCents <= 0) {
    throw new ApiError(409, `Already credited in full: ${fmt(calc.amountCents)} owed, ${fmt(alreadyCredited)} credited`);
  }
  // Nothing owed yet and the month isn't over: there is nothing to approve
  if (prior.length === 0 && calc.amountCents === 0 && !calc.periodComplete) throw new ApiError(400, "Nothing is owed so far this month");

  const sequence = prior.length + 1;
  let stripe = null;
  if (dueCents > 0) {
    const customer = await Customer.findById(contract.customerId._id);
    const sc = await stripeSvc.resolveCustomer(customer);
    const invoice = await stripeSvc.findInvoice(sc.id, contract.currency, dueCents);
    const what = calc.ruleType === "per_hour" ? `${calc.fullHours} full hours down` : `uptime ${calc.uptimePercent}%`;
    const basis = calc.charges.basis === "base_and_usage" ? "base + usage" : "base fee";
    const base = `SLA ${calc.outcome} ${month}: ${what} (${calc.discountPercent}% of ${basis})`;
    const description =
      sequence === 1 ? base : `${base}, additional: ${fmt(calc.amountCents)} owed minus ${fmt(alreadyCredited)} already credited`;
    const { note, mode } = await stripeSvc.createCreditNote({
      invoice,
      amountCents: dueCents,
      outcome: calc.outcome,
      description,
      idempotencyKey: `ouch-${contract._id}-${month}-${sequence}-${dueCents}`,
      metadata: {
        ouch_contract: String(contract._id),
        ouch_month: month,
        ouch_uptime: String(calc.uptimePercent),
        ouch_approval: String(sequence),
        ouch_owed_total: String(calc.amountCents),
        ouch_already_credited: String(alreadyCredited),
      },
    });
    stripe = { customerId: sc.id, invoiceId: invoice.id, creditNoteId: note.id, creditNoteNumber: note.number, mode };
  }

  try {
    await Credit.create({
      merchantId: req.merchantId,
      contractId: contract._id,
      month,
      sequence,
      amountCents: Math.max(0, dueCents),
      owedTotalCents: calc.amountCents,
      alreadyCreditedCents: alreadyCredited,
      calculation: calc,
      approvedAt: new Date(),
      ...(stripe ? { stripe } : {}),
    });
  } catch (err) {
    if (err.code === 11000) throw new ApiError(409, "This was just approved by someone else. Refresh the page.");
    throw err;
  }
  res.status(201).json({ contractId: contract._id, customer: contract.customerId, allowEarlyApproval: demo.allowEarlyApproval, ...(await creditFor(contract, month)) });
};

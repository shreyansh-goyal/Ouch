const { Customer, Contract, Credit } = require("../models");
const { extractRules } = require("../services/contractAgent.service");
const { checkBilling } = require("../services/billingCheck.service");
const { buildCards } = require("../services/questionCards.service");
const fs = require("node:fs/promises");
const path = require("node:path");
const ApiError = require("../utils/ApiError");

const toCents = (fee) => (Number(fee) > 0 ? Math.round(Number(fee) * 100) : null);

// Stripe check + question cards for a rule set. Stripe errors become a problem, not a failure,
// so a paid extraction is never thrown away.
async function review(rules) {
  let stripe;
  try {
    stripe = await checkBilling({ ref: rules.customerReference, currency: rules.currency, feeCents: toCents(rules.monthlyFee) });
  } catch (err) {
    stripe = { ok: false, problem: `Couldn't check Stripe right now: ${err.message}. Try "Check Stripe again".` };
  }
  let cards = [];
  try {
    cards = await buildCards(rules, stripe);
  } catch (err) {
    stripe.warning = [stripe.warning, `Couldn't build every question: ${err.message}`].filter(Boolean).join(" ");
  }
  return { stripe, cards };
}

// POST /api/contracts/extract  { text } -> proposed rules, Stripe check, question cards
exports.extract = async (req, res) => {
  const rules = await extractRules(req.body.text, { merchantId: req.merchantId });
  res.json({ rules, ...(await review(rules)) });
};

// POST /api/contracts/review  { rules } -> Stripe check and question cards again, after answers changed the rules
exports.review = async (req, res) => {
  res.json(await review(req.body.rules));
};

// GET /api/contracts/samples -> the sample contracts for the demo (backend/samples/*.md)
const SAMPLES_DIR = path.join(__dirname, "../../samples");
exports.samples = async (req, res) => {
  const files = (await fs.readdir(SAMPLES_DIR)).filter((f) => /^\d+-.*\.md$/.test(f)).sort();
  const out = [];
  for (const f of files) {
    const text = await fs.readFile(path.join(SAMPLES_DIR, f), "utf8");
    const title = (text.match(/^#\s*(.+)$/m) || [null, f])[1];
    out.push({ id: f.replace(/\.md$/, ""), title, text });
  }
  res.json(out);
};

// POST /api/contracts/check-stripe  { ref, currency, feeCents } -> re-check after fixing things in Stripe
exports.checkStripe = async (req, res) => {
  res.json(await checkBilling(req.body));
};

// POST /api/contracts
exports.create = async (req, res) => {
  // The customer is identified by the reference in the contract, confirmed in Stripe; no manual linking
  const ref = req.body.customerReference;
  const name = (n) => n || ref;

  let customer = await Customer.findOne({ merchantId: req.merchantId, ref });
  if (!customer && (await Customer.exists({ ref }))) {
    throw new ApiError(409, `Reference ${ref} is already used by another account`);
  }
  // Cheap check first, so a duplicate doesn't cost Stripe calls (the unique index still guards races)
  if (customer && (await Contract.exists({ customerId: customer._id }))) {
    throw new ApiError(409, `${customer.name} already has a contract. Delete it first to replace it.`);
  }

  // The customer must exist and be billed in Stripe before the contract is saved
  const stripe = await checkBilling({ ref, currency: req.body.currency, feeCents: req.body.feeCents });
  if (!stripe.ok) throw new ApiError(422, stripe.problem);

  if (customer) {
    customer.stripeCustomerId = stripe.customer.id;
    await customer.save();
  } else {
    // First contract for this customer: add them to Ouch from the contract, falling back to Stripe's details
    const email = req.body.billingEmail || (stripe.customer.email && stripe.customer.email.toLowerCase());
    try {
      customer = await Customer.create({
        merchantId: req.merchantId,
        ref,
        name: name(req.body.customerName || stripe.customer.name),
        ...(email ? { email } : {}),
        stripeCustomerId: stripe.customer.id,
      });
    } catch (err) {
      if (err.code === 11000) throw new ApiError(409, `Reference ${ref} is already in use`);
      throw err;
    }
  }

  const { customerName, ...fields } = req.body;
  try {
    res.status(201).json(await Contract.create({ ...fields, customerId: customer._id, merchantId: req.merchantId }));
  } catch (err) {
    if (err.code === 11000) throw new ApiError(409, `${customer.name} already has a contract. Delete it first to replace it.`);
    throw err;
  }
};

exports.list = async (req, res) => {
  res.json(await Contract.find({ merchantId: req.merchantId }).populate("customerId", "name email ref"));
};

// DELETE /api/contracts/:id  (not allowed once a credit has been approved under it)
exports.remove = async (req, res) => {
  const contract = await Contract.findOne({ _id: req.params.id, merchantId: req.merchantId });
  if (!contract) throw new ApiError(404, "Contract not found");
  if (await Credit.exists({ contractId: contract._id })) {
    throw new ApiError(409, "This contract has approved credits and can't be deleted");
  }
  await contract.deleteOne();
  res.status(204).end();
};

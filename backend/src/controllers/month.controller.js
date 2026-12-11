// Close month (demo): moves every client's Stripe test clock to the start of the next month, so
// Stripe drafts, finalizes and charges the next invoice: next month's base fee in advance, this
// month's bandwidth, and any approved SLA credit as a negative line.
// Advancing a clock takes a minute or two, so this runs in the background and the dashboard polls.
const { Contract, Customer } = require("../models");
const { creditFor } = require("../services/sla.service");
const stripeSvc = require("../services/stripe.service");
const { syncInvoice } = require("../services/invoiceSync.service");
const { monthRange } = require("../utils/month");
const ApiError = require("../utils/ApiError");

const jobs = new Map(); // merchantId -> latest close job (in memory; fine for a single demo server)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForClock(stripe, id) {
  for (let i = 0; i < 300; i++) {
    const c = await stripe.testHelpers.testClocks.retrieve(id);
    if (c.status === "ready") return c;
    if (c.status === "internal_failure") throw new Error(`Stripe test clock ${id} failed to advance`);
    await sleep(2000);
  }
  throw new Error(`Stripe test clock ${id} is still advancing after 10 minutes`);
}

// Start of the month after the clock's current time, plus a few minutes
function nextMonthStart(frozenTime) {
  const d = new Date(frozenTime * 1000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 5) / 1000;
}

async function runClose(job, merchantId, customers) {
  const stripe = stripeSvc.getStripe();
  try {
    // 1. Past midnight: Stripe drafts each next invoice (base in advance + usage + pending credit items)
    job.step = "Stripe is creating next month's invoices";
    await Promise.all(job.clocks.map((c) => stripe.testHelpers.testClocks.advance(c.id, { frozen_time: c.to })));
    await Promise.all(job.clocks.map((c) => waitForClock(stripe, c.id)));
    // 2. A few hours later: Stripe finalizes the drafts and charges the cards
    job.step = "Stripe is finalizing and charging the invoices";
    await Promise.all(job.clocks.map((c) => stripe.testHelpers.testClocks.advance(c.id, { frozen_time: c.to + 3 * 3600 })));
    await Promise.all(job.clocks.map((c) => waitForClock(stripe, c.id)));

    // 3. Read the new invoices (the webhook does this too; this covers a late or missing webhook)
    job.step = "Reading the invoices";
    stripeSvc.clearChargesCache();
    stripeSvc.forgetCustomerNow(); // the clocks moved: usage is now stamped in the new month
    job.invoices = [];
    for (const cust of customers) {
      const { data } = await stripe.invoices.list({ customer: cust.stripeCustomerId, limit: 3 });
      for (const inv of data) await syncInvoice(inv);
      const inv = data.find((i) => i.created >= job.clocks.find((c) => c.customerIds.includes(cust.stripeCustomerId))?.to - 86400);
      if (inv) {
        const credit = inv.lines.data.filter((l) => l.metadata?.ouch_sla_credit === "true").reduce((s, l) => s + l.amount, 0);
        job.invoices.push({
          customer: cust.name, ref: cust.ref, number: inv.number, status: inv.status, currency: inv.currency,
          totalCents: inv.total, creditCents: credit, paidCents: inv.amount_paid, hostedInvoiceUrl: inv.hosted_invoice_url,
        });
      }
    }
    job.state = "done";
    job.step = "Done";
    job.finishedAt = new Date();
  } catch (err) {
    job.state = "failed";
    job.error = err.message;
    job.finishedAt = new Date();
  }
}

// GET /api/month/close -> the latest close job for this login
exports.status = async (req, res) => {
  res.json(jobs.get(String(req.merchantId)) || { state: "idle" });
};

// POST /api/month/close { month, force }
exports.close = async (req, res) => {
  const key = String(req.merchantId);
  const running = jobs.get(key);
  if (running && running.state === "running") throw new ApiError(409, "Close month is already running");
  const month = req.body?.month;
  if (!monthRange(month)) throw new ApiError(400, "month must be YYYY-MM");

  // Warn about credits nobody has approved yet: closing now leaves them off the invoice
  const contracts = await Contract.find({ merchantId: req.merchantId }).populate("customerId", "name ref stripeCustomerId");
  const unapproved = [];
  for (const c of contracts) {
    const r = await creditFor(c, month);
    if (r.remainingCents > 0) unapproved.push({ customer: c.customerId?.name, ref: c.customerId?.ref, remainingCents: r.remainingCents, currency: r.currency });
  }
  if (unapproved.length && !req.body?.force) {
    return res.status(409).json({ error: "Some credits are not approved yet", code: "unapproved", unapproved });
  }

  const customers = await Customer.find({ merchantId: req.merchantId, stripeCustomerId: { $nin: [null, ""] } }).lean();
  const stripe = stripeSvc.getStripe();
  const byClock = new Map();
  for (const cust of customers) {
    const sc = await stripe.customers.retrieve(cust.stripeCustomerId);
    if (sc.deleted || !sc.test_clock) continue;
    const clockId = typeof sc.test_clock === "string" ? sc.test_clock : sc.test_clock.id;
    if (!byClock.has(clockId)) byClock.set(clockId, []);
    byClock.get(clockId).push(cust.stripeCustomerId);
  }
  if (!byClock.size) throw new ApiError(422, "No client is on a Stripe test clock. Run npm run seed first.");

  const clocks = [];
  for (const [id, customerIds] of byClock) {
    const clock = await stripe.testHelpers.testClocks.retrieve(id);
    clocks.push({ id, customerIds, from: clock.frozen_time, to: nextMonthStart(clock.frozen_time) });
  }
  const job = { state: "running", step: "Starting", month, startedAt: new Date(), clocks, unapprovedSkipped: unapproved, invoices: [] };
  jobs.set(key, job);
  runClose(job, req.merchantId, customers); // not awaited: the dashboard polls GET /api/month/close
  res.status(202).json(job);
};

// Question cards (PRD v2, section 6): after the agent extracts a rule set, Ouch checks it against the
// contract text and Stripe and raises one card per open issue. Saving stays blocked until every card
// is answered. The agent proposes; these checks are code, and a person decides.
//
// Card: { id, kind, field, question, clause, options: [{ value, label, detail }], recommended }
//   kind: missing | ambiguous | mismatch | unsupported | low_confidence
const { runTool } = require("../tools");
const stripeSvc = require("./stripe.service");
const { monthRange } = require("../utils/month");

const LABELS = {
  customerName: "the client name", customerReference: "the client reference", billingEmail: "the billing email",
  monthlyFee: "the base fee", usageRate: "the bandwidth rate", currency: "the currency", ruleType: "the credit rule",
  promisedUptime: "the promised uptime", tiers: "the credit tiers", perHour: "the per-hour credit", chargesBasis: "which charges count",
  capPercent: "the cap", maintenanceWindows: "the maintenance windows", minOutageMinutes: "the minimum outage length",
  outcome: "how credits are given", billingTiming: "when the base fee is billed",
};

const fmt = (cents, cur) => new Intl.NumberFormat("en-US", { style: "currency", currency: (cur || "usd").toUpperCase() }).format(cents / 100);
const words = (s) => new Set(String(s || "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !["gmbh", "ltd", "inc", "llc", "the"].includes(w)));
const thisMonth = () => new Date().toISOString().slice(0, 7);

// Best Stripe client for a contract without a reference: shared words in the name, or the email domain
function bestMatch(rules, clients) {
  const nameWords = words(rules.customerName);
  const domain = String(rules.billingEmail || "").split("@")[1] || "";
  let best = null;
  let bestScore = 0;
  for (const c of clients) {
    let score = [...words(c.name)].filter((w) => nameWords.has(w)).length * 2;
    if (domain && String(c.email || "").endsWith("@" + domain)) score += 3;
    if (score > bestScore) [best, bestScore] = [c, score];
  }
  return best;
}

// The percentage a typical outage would earn, to show what each "which charges count" answer costs
function examplePercent(rules) {
  if (rules.ruleType === "per_hour" && rules.perHour) {
    const pct = 2 * rules.perHour.percent;
    return { pct: rules.perHour.maxPercent != null ? Math.min(pct, rules.perHour.maxPercent) : pct, what: "a 2-hour outage" };
  }
  const tiers = (rules.tiers || []).slice().sort((a, b) => a.discountPercent - b.discountPercent);
  if (tiers.length) return { pct: tiers[0].discountPercent, what: `uptime just below ${tiers[0].threshold}%` };
  return null;
}

/**
 * @param rules   the agent's rule set (contract agent schema), possibly updated with answers
 * @param stripe  the billing check result for rules.customerReference (or null)
 */
async function buildCards(rules, stripe) {
  const cards = [];
  const cur = (rules.currency || "usd").toLowerCase();
  const clauseFor = (field) => (rules.evidence || []).find((e) => e.field === field)?.clause || null;
  const handled = new Set(); // fields that already have a dedicated card

  // Who is this client in Stripe? The matched customer, else the best guess among clients in that currency
  let client = null;
  let clients = [];
  try {
    clients = (await runTool("list_stripe_clients", { currency: cur })).clients;
  } catch {
    clients = [];
  }
  if (stripe?.ok && stripe.customer) client = clients.find((c) => c.id === stripe.customer.id) || null;

  // 1. Missing or unknown reference: pick the Stripe customer
  const refUnknown = Boolean(rules.customerReference) && !stripe?.customer && !clients.some((c) => c.ref === rules.customerReference);
  if (!rules.customerReference || refUnknown) {
    const guess = bestMatch(rules, clients);
    client = guess;
    cards.push({
      id: "customerReference",
      kind: refUnknown ? "mismatch" : "missing",
      field: "customerReference",
      question: refUnknown
        ? `The contract says reference ${rules.customerReference}, but no Stripe customer has it. Which Stripe customer is this?`
        : "No client reference found in the contract. Which Stripe customer is this?",
      clause: rules.customerName ? `Client: ${rules.customerName}` : null,
      options: clients.map((c) => ({
        value: c.ref,
        label: `${c.name || c.id} (${c.ref})`,
        detail: `${c.email || "no email"} · bills ${fmt(c.baseCents, cur)} a month`,
      })),
      recommended: guess ? guess.ref : null,
    });
    handled.add("customerReference");
  }

  // 2. Which charges count, with the money impact of each answer
  if (rules.chargesBasis === "unclear") {
    const ex = examplePercent(rules);
    let charges = null;
    if (client) {
      try {
        charges = await stripeSvc.chargesForMonth(client.id, monthRange(thisMonth()));
      } catch {
        charges = null;
      }
    }
    const base = charges?.baseCents ?? (rules.monthlyFee ? Math.round(rules.monthlyFee * 100) : null);
    const usage = charges?.usageCents ?? null;
    const impact = (cents) => (ex && cents != null ? `${fmt(Math.round((cents * ex.pct) / 100), cur)} for ${ex.what}` : null);
    const reading = (rules.ambiguities || []).find((a) => a.field === "chargesBasis")?.agentReading || "";
    const readsUsage = /includ/i.test(reading) && /(bandwidth|usage|data|transfer)/i.test(reading) && !/exclud|only the base|base fee only/i.test(reading);
    cards.push({
      id: "chargesBasis",
      kind: "ambiguous",
      field: "chargesBasis",
      question: `"Monthly charges" isn't defined: does the credit apply to the base fee only, or base + bandwidth?`,
      clause: clauseFor("chargesBasis") || clauseFor("perHour") || clauseFor("tiers"),
      agentReading: reading || null,
      options: [
        { value: "base", label: "Base fee only", detail: impact(base) },
        { value: "base_and_usage", label: "Base fee + bandwidth", detail: impact(base != null && usage != null ? base + usage : null) },
      ],
      recommended: readsUsage ? "base_and_usage" : "base",
    });
    handled.add("chargesBasis");
  }

  // 3. Base fee in the contract vs what Stripe bills
  const feeCents = rules.monthlyFee ? Math.round(rules.monthlyFee * 100) : null;
  if (client && feeCents && client.baseCents && feeCents !== client.baseCents) {
    cards.push({
      id: "monthlyFee",
      kind: "mismatch",
      field: "monthlyFee",
      question: `The contract says ${fmt(feeCents, cur)} base; Stripe bills ${client.name || client.ref} ${fmt(client.baseCents, cur)}. Which is right?`,
      clause: clauseFor("monthlyFee"),
      options: [
        { value: client.baseCents / 100, label: `${fmt(client.baseCents, cur)}, what Stripe bills`, detail: "Credits are worked out on what Stripe actually charges" },
        { value: feeCents / 100, label: `${fmt(feeCents, cur)}, as in the contract`, detail: "Then correct the price in Stripe as well" },
      ],
      recommended: client.baseCents / 100,
    });
    handled.add("monthlyFee");
  }

  // 4. No rule Ouch can run
  if (!["tiered_percent", "per_hour"].includes(rules.ruleType)) {
    cards.push({
      id: "ruleType",
      kind: "missing",
      field: "ruleType",
      question: "The agent found no credit rule Ouch can run. Which kind of rule is it?",
      clause: clauseFor("ruleType"),
      options: [
        { value: "tiered_percent", label: "Percentage below an uptime level", detail: "Fill in the tiers below" },
        { value: "per_hour", label: "Percentage per full hour down", detail: "Fill in the % per hour below" },
      ],
      recommended: null,
    });
    handled.add("ruleType");
  }

  // 5. Clauses Ouch can't run: keep them as notes, handled outside Ouch
  (rules.unsupportedClauses || []).forEach((u, i) => {
    cards.push({
      id: `unsupported-${i}`,
      kind: "unsupported",
      field: null,
      question: `${u.description} Ouch can't calculate this. Store it as a note?`,
      clause: u.clause,
      options: [{ value: "note", label: "Store as a note, handled outside Ouch", detail: null }],
      recommended: "note",
      note: `${u.clause}: ${u.description}`,
    });
  });

  // 6. Other ambiguities the agent raised
  (rules.ambiguities || []).forEach((a, i) => {
    if (a.field && handled.has(a.field)) return;
    cards.push({
      id: `ambiguity-${i}`,
      kind: "ambiguous",
      field: a.field,
      question: a.question,
      clause: a.field ? clauseFor(a.field) : null,
      agentReading: a.agentReading,
      options: [
        { value: "agent", label: "Use the agent's reading", detail: a.agentReading },
        { value: "note", label: "Keep as a note, handle outside Ouch", detail: null },
      ],
      recommended: "agent",
      note: `${a.question} (agent's reading: ${a.agentReading})`,
    });
  });

  // 7. Low-confidence values: a person confirms them
  for (const e of rules.evidence || []) {
    if (e.confidence !== "low" || handled.has(e.field)) continue;
    handled.add(e.field);
    cards.push({
      id: `confidence-${e.field}`,
      kind: "low_confidence",
      field: e.field,
      question: `The agent isn't sure about ${LABELS[e.field] || e.field}. Check it in the rules below.`,
      clause: e.clause,
      options: [{ value: "checked", label: "I checked it", detail: null }],
      recommended: "checked",
    });
  }

  return cards;
}

module.exports = { buildCards };

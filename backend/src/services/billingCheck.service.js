const { runTool } = require("../tools");

// Is the contract's customer real and billed in Stripe? Decides whether a contract may be saved.
// It uses the same tools an AI agent would get, in a fixed order, and the rules below stay in code
// even if an agent later does the looking up: the model can explain, this decides.
//
// Returns { ok, ref, problem, warning, customer, billing }. Throws only if Stripe itself fails.
async function checkBilling({ ref, currency, feeCents }) {
  const result = { ok: false, ref: ref || null, problem: null, warning: null, customer: null, billing: null };
  if (!ref) {
    result.problem = "The contract has no customer reference, so I can't look the customer up in Stripe. Add the reference (e.g. NW-001) to the contract.";
    return result;
  }
  const cur = (currency || "usd").toLowerCase();
  const CUR = cur.toUpperCase();
  const money = (cents) => `${CUR} ${(cents / 100).toFixed(2)}`;

  const { customers } = await runTool("find_stripe_customer", { ref });
  if (customers.length === 0) {
    result.problem = `I can't find a customer with reference ${ref} in your Stripe account. Create the customer in Stripe with metadata ouch_ref = ${ref}, and bill them (a subscription or an invoice), before continuing.`;
    return result;
  }
  if (customers.length > 1) {
    result.problem = `${customers.length} Stripe customers have reference ${ref} (${customers.map((c) => c.id).join(", ")}). Keep only one before continuing.`;
    return result;
  }
  const customer = customers[0];
  result.customer = customer;

  const { subscriptions, invoices } = await runTool("list_customer_billing", { customerId: customer.id, currency: cur });
  if (subscriptions.length === 0 && invoices.length === 0) {
    result.problem = `Found ${customer.name || customer.id} in Stripe, but they have no ${CUR} subscription or invoice. Create their subscription or invoice in Stripe before continuing.`;
    return result;
  }
  result.billing = { subscriptions, invoices };
  result.ok = true;

  const warnings = [];
  const amounts = [...subscriptions, ...invoices].map((x) => x.amountCents);
  if (feeCents && !amounts.includes(feeCents)) {
    warnings.push(`The contract fee is ${money(feeCents)}, but Stripe bills this customer ${[...new Set(amounts)].map(money).join(", ")}. Check which one is right.`);
  }
  if (!invoices.some((i) => i.status === "paid")) {
    warnings.push("There is no paid invoice yet, so a credit note can't be created until one is paid.");
  }
  result.warning = warnings.length ? warnings.join(" ") : null;
  return result;
}

module.exports = { checkBilling };

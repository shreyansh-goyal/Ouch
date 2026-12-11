const { z } = require("zod");
const { findStripeCustomers, listBilling, listClients } = require("../services/stripe.service");

// Read-only Stripe lookups. Arguments are required and nullable-free so they also work in a model's strict mode.
module.exports = [
  {
    name: "find_stripe_customer",
    description:
      "Find customers in the Stripe account whose metadata ouch_ref equals the given customer reference (e.g. NW-001). " +
      "Returns every match; zero means the customer doesn't exist in Stripe, more than one means the reference is ambiguous.",
    input: z.object({ ref: z.string().min(1).max(100).describe("Customer reference from the contract, e.g. NW-001") }),
    readOnly: true,
    run: async ({ ref }) => ({ ref, customers: await findStripeCustomers(ref) }),
  },
  {
    name: "list_customer_billing",
    description:
      "List a Stripe customer's live subscriptions (active, trialing, past_due) and paid or open invoices in one currency, " +
      "with amounts in cents. Use it after find_stripe_customer to see whether and how much the customer is billed.",
    input: z.object({
      customerId: z.string().regex(/^cus_[A-Za-z0-9]+$/, "a Stripe customer id (cus_…)").describe("Stripe customer id"),
      currency: z.string().length(3).toLowerCase().describe("Three-letter currency code, e.g. usd"),
    }),
    readOnly: true,
    run: async ({ customerId, currency }) => ({ customerId, currency, ...(await listBilling(customerId, currency)) }),
  },
  {
    name: "list_stripe_clients",
    description:
      "List every client in the Stripe account that has an ouch_ref and a live subscription in the given currency, " +
      "with name, email, reference and fixed monthly fee in cents. Use it when a contract has no reference, to find the matching client.",
    input: z.object({ currency: z.string().length(3).toLowerCase().describe("Three-letter currency code, e.g. eur") }),
    readOnly: true,
    run: async ({ currency }) => ({ currency, clients: await listClients(currency) }),
  },
];

const { z } = require("zod");

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "invalid id");
const percent = z.number().min(0).max(100);

const register = z.object({
  name: z.string().trim().min(1),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8, "must be at least 8 characters"),
});

const login = z.object({
  email: z.string().trim().toLowerCase(),
  password: z.string().min(1),
});

const ref = z.string().trim().regex(/^[A-Za-z0-9_-]{1,40}$/, "letters, digits, - and _ only (e.g. NW-001)");

const customer = z.object({
  name: z.string().trim().min(1),
  email: z.string().trim().toLowerCase().email().optional(),
  ref: ref.optional(),
});

// Simulator events: one server changed state
const event = z.object({
  eventId: z.string().trim().min(1).max(100),
  ref,
  status: z.enum(["down", "up"]),
});

// Simulator sync: the full current state, sent periodically to fix missed events
const sync = z.object({
  states: z.array(z.object({ ref, status: z.enum(["down", "up"]) })).max(500),
});

// Example: promisedUptime 99, tiers [{ maxUptime: 97, discountPercent: 5 }]
// inclusive true = "uptime at or below maxUptime"; false = strictly "below maxUptime"
// The customer is found (or created) by customerReference, after it's confirmed in Stripe
const contract = z.object({
  customerReference: ref,
  customerName: z.string().trim().min(1).max(200).optional(),
  feeCents: z.number().int().positive(),
  currency: z.string().trim().length(3).toLowerCase().default("usd"),
  promisedUptime: percent,
  tiers: z.array(z.object({ maxUptime: percent, inclusive: z.boolean().default(true), discountPercent: percent })),
  outcome: z.enum(["refund", "credit"]).default("credit"),
  billingTiming: z.enum(["advance", "arrears", "unspecified"]).default("unspecified"),
  sourceText: z.string().max(50000).optional(),
  billingEmail: z.string().trim().toLowerCase().email().optional(),
});

// Text sent to the contract agent
const contractText = z.object({
  text: z.string().trim().min(20, "paste the contract text").max(50000, "contract is too long (max 50,000 characters)"),
});

// Re-check a contract's customer in Stripe
const stripeCheck = z.object({
  ref: z.string().trim().max(100).optional(),
  currency: z.string().trim().length(3).toLowerCase().default("usd"),
  feeCents: z.number().int().positive().optional(),
});

module.exports = { register, login, customer, event, sync, contract, contractText, stripeCheck };

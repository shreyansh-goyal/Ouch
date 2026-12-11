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

// A client's rule set (see models/Contract.js). tiered_percent needs tiers; per_hour needs perHour.
// inclusive true = "uptime at or below maxUptime"; false = strictly "below maxUptime"
// The customer is found (or created) by customerReference, after it's confirmed in Stripe
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "time must be HH:MM");
const timeZone = z.string().trim().refine((tz) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, "unknown time zone");
const contract = z
  .object({
    customerReference: ref,
    customerName: z.string().trim().min(1).max(200).optional(),
    feeCents: z.number().int().positive(),
    currency: z.string().trim().length(3).toLowerCase().default("usd"),
    promisedUptime: percent.nullish(),
    ruleType: z.enum(["tiered_percent", "per_hour"]).default("tiered_percent"),
    tiers: z.array(z.object({ maxUptime: percent, inclusive: z.boolean().default(true), discountPercent: percent })).default([]),
    perHour: z.object({ percent: percent, maxPercent: percent.nullish() }).nullish(),
    chargesBasis: z.enum(["base", "base_and_usage"]).default("base"),
    capPercent: percent.nullish(),
    exclusions: z
      .object({
        windows: z
          .array(
            z.object({
              day: z.enum(["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]),
              start: hhmm,
              end: hhmm,
              timeZone: timeZone.default("UTC"),
            })
          )
          .max(14)
          .default([]),
        minOutageMinutes: z.number().min(0).max(1440).default(0),
      })
      .default({ windows: [], minOutageMinutes: 0 }),
    outcome: z.enum(["refund", "credit"]).default("credit"),
    billingTiming: z.enum(["advance", "arrears", "unspecified"]).default("unspecified"),
    sourceText: z.string().max(50000).optional(),
    billingEmail: z.string().trim().toLowerCase().email().optional(),
    notes: z.array(z.string().max(2000)).max(30).default([]), // clauses handled outside Ouch
  })
  .refine((c) => c.ruleType !== "tiered_percent" || c.tiers.length > 0, { message: "add at least one tier", path: ["tiers"] })
  .refine((c) => c.ruleType !== "per_hour" || c.perHour, { message: "set the % per hour", path: ["perHour"] });

// A rule set sent back for a fresh Stripe check and question cards (shape of the agent's output)
const contractReview = z.object({ rules: z.object({}).passthrough() });

// Judge control: a finished outage of a fixed length
// Control room: demo speed for live outages
const speed = z.object({ timeScale: z.number().int().min(1).max(1440) });

// Control room quick outage
const outage = z.object({ ref: z.string().min(1).max(40), minutes: z.number().positive().max(24 * 60) });

// Client portal
const portalRegister = z.object({
  name: z.string().trim().min(1).max(100),
  company: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8, "must be at least 8 characters").max(200),
});
const rackCount = z.object({ racks: z.number().int().min(1).max(require("../config/plans").maxRacks) });

// Simulator: bandwidth used since the last report, per server
const usage = z.object({
  reports: z.array(z.object({ ref, gb: z.number().int().positive().max(1_000_000) })).max(500),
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

module.exports = { register, login, customer, event, sync, contract, contractText, contractReview, stripeCheck, portalRegister, rackCount, usage, outage, speed };

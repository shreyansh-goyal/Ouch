// Nimbus's self-serve offer (the portal). Enterprise clients with signed contracts have their own terms.
module.exports = {
  currency: "usd",
  rack: {
    lookupKey: "ouch_portal_rack_usd",
    name: "Server rack",
    unitAmountCents: 100000, // $1,000 per rack per month, billed in advance
  },
  bandwidth: {
    lookupKey: "ouch_portal_bandwidth_usd",
    name: "Bandwidth (portal)",
    // Graduated: the first 1,000 GB of the month at 4 cents, every GB after that at 3 cents (billed in arrears)
    tiers: [
      { upTo: 1000, centsPerGb: 4 },
      { upTo: null, centsPerGb: 3 },
    ],
  },
  maxRacks: 20,
  // The standard SLA every portal customer gets: a credit on the rack fee only, never on bandwidth
  standardSla: {
    promisedUptime: 97,
    ruleType: "tiered_percent",
    chargesBasis: "base",
    tiers: [
      { maxUptime: 97, inclusive: false, discountPercent: 5 },
      { maxUptime: 95, inclusive: false, discountPercent: 10 },
    ],
    capPercent: 10,
    text:
      "Nimbus Standard SLA. Nimbus commits to 97% availability of the client's racks in each calendar month. " +
      "If availability falls below 97%, the client receives a credit of 5% of that month's rack fees; below 95%, 10%. " +
      "Credits apply to rack fees only (bandwidth charges are excluded), are capped at 10% of the rack fees, " +
      "and are deducted from the next invoice.",
  },
};

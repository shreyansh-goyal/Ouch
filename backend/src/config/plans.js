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
  // Portal customers get an uptime target we report against, but no service credits.
  // Credits are for enterprise clients with a signed SLA (added through the Contract agent).
  uptimeTarget: 97,
};

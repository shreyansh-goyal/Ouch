// Answer key for the SLA calculation (PRD v2, section 10). Run: npm test
const test = require("node:test");
const assert = require("node:assert/strict");
const { calculate } = require("../src/services/calculation");

const DEC = { start: new Date("2026-12-01T00:00:00Z"), end: new Date("2027-01-01T00:00:00Z") };
const NOW = new Date("2026-12-20T00:00:00Z");
const MIN = 60 * 1000;

// A finished incident of exact length (as the preset buttons create them)
const outage = (startIso, minutes, source = "preset") => ({
  _id: startIso,
  startedAt: new Date(startIso),
  endedAt: new Date(new Date(startIso).getTime() + minutes * MIN),
  source,
});

const northwind = {
  ruleType: "tiered_percent", promisedUptime: 99.9, currency: "usd", chargesBasis: "base_and_usage", capPercent: 30,
  tiers: [{ maxUptime: 99.9, inclusive: false, discountPercent: 10 }, { maxUptime: 99, inclusive: false, discountPercent: 25 }],
};
const brightwave = {
  ruleType: "per_hour", currency: "eur", chargesBasis: "base", perHour: { percent: 5, maxPercent: 50 },
};
const kestrel = {
  ruleType: "tiered_percent", promisedUptime: 99.9, currency: "gbp", chargesBasis: "base",
  tiers: [{ maxUptime: 99.9, inclusive: false, discountPercent: 10 }, { maxUptime: 99.5, inclusive: false, discountPercent: 20 }],
  exclusions: { windows: [{ day: "sunday", start: "02:00", end: "04:00", timeZone: "UTC" }], minOutageMinutes: 5 },
};
const NW_CHARGES = { baseCents: 200000, usageCents: 24000 };
const BW_CHARGES = { baseCents: 180000, usageCents: 48000 };
const KS_CHARGES = { baseCents: 150000, usageCents: 24000 };

test("Northwind: 45-min outage -> 99.899%, 10% of base + bandwidth = $224", () => {
  const r = calculate({ contract: northwind, incidents: [outage("2026-12-14T10:00:00Z", 45)], range: DEC, now: NOW, charges: NW_CHARGES });
  assert.equal(r.downtimeMinutes, 45);
  assert.equal(r.uptimePercent, 99.899);
  assert.equal(r.discountPercent, 10);
  assert.equal(r.charges.chargesCents, 224000);
  assert.equal(r.amountCents, 22400);
});

test("Brightwave: 2.5-hour outage -> 2 full hours x 5% = 10% of base = EUR 180", () => {
  const r = calculate({ contract: brightwave, incidents: [outage("2026-12-15T08:00:00Z", 150)], range: DEC, now: NOW, charges: BW_CHARGES });
  assert.equal(r.fullHours, 2);
  assert.equal(r.discountPercent, 10);
  assert.equal(r.amountCents, 18000);
});

test("Brightwave read as base + bandwidth would be EUR 228 (the question card's other answer)", () => {
  const r = calculate({
    contract: { ...brightwave, chargesBasis: "base_and_usage" }, incidents: [outage("2026-12-15T08:00:00Z", 150)],
    range: DEC, now: NOW, charges: BW_CHARGES,
  });
  assert.equal(r.amountCents, 22800);
});

test("Kestrel: 3-min blip and Sunday maintenance incident are both excluded -> GBP 0", () => {
  const r = calculate({
    contract: kestrel,
    incidents: [outage("2026-12-06T02:10:00Z", 55, "seed"), outage("2026-12-16T14:00:00Z", 3)],
    range: DEC, now: NOW, charges: KS_CHARGES,
  });
  assert.equal(r.downtimeMinutes, 0);
  assert.equal(r.uptimePercent, 100);
  assert.equal(r.amountCents, 0);
  assert.equal(r.incidents[0].exclusion.reason, "maintenance");
  assert.equal(r.incidents[1].exclusion.reason, "short_outage");
  assert.equal(r.excludedMinutes, 58);
});

test("Tier edge: 44.7 min down is 99.89987% (rounds to 99.9%) and still earns the 10% tier", () => {
  const r = calculate({ contract: northwind, incidents: [outage("2026-12-14T10:00:00Z", 44.7)], range: DEC, now: NOW, charges: NW_CHARGES });
  assert.equal(r.uptimePercent, 99.9); // what the screen shows
  assert.ok(r.uptimeExact < 99.9);
  assert.equal(r.discountPercent, 10);
});

test("Outage partly inside the maintenance window counts only the minutes outside it", () => {
  // Sunday 13 Dec 03:30-04:30 UTC: 30 min inside the 02:00-04:00 window, 30 min outside
  const r = calculate({ contract: kestrel, incidents: [outage("2026-12-13T03:30:00Z", 60)], range: DEC, now: NOW, charges: KS_CHARGES });
  assert.equal(r.downtimeMinutes, 30);
  assert.equal(r.incidents[0].exclusion.reason, "partly_maintenance");
});

test("Maintenance window in a local time zone: Sunday 02:00-04:00 Europe/Berlin is 01:00-03:00 UTC in winter", () => {
  const contract = { ...kestrel, exclusions: { windows: [{ day: "sun", start: "02:00", end: "04:00", timeZone: "Europe/Berlin" }] } };
  const r = calculate({ contract, incidents: [outage("2026-12-13T01:30:00Z", 60)], range: DEC, now: NOW, charges: KS_CHARGES });
  assert.equal(r.downtimeMinutes, 0);
});

test("Cap: 12 full hours x 5% = 60%, limited by maxPercent 50 and contract cap 30 -> 30%", () => {
  const r = calculate({
    contract: { ...brightwave, capPercent: 30 }, incidents: [outage("2026-12-10T00:00:00Z", 12 * 60)],
    range: DEC, now: NOW, charges: BW_CHARGES,
  });
  assert.equal(r.uncappedPercent, 50);
  assert.equal(r.capApplied, true);
  assert.equal(r.discountPercent, 30);
  assert.equal(r.amountCents, 54000);
});

test("Bigger tier: 8 hours down -> below 99% -> 25% of $2,240 = $560", () => {
  const r = calculate({ contract: northwind, incidents: [outage("2026-12-10T00:00:00Z", 8 * 60)], range: DEC, now: NOW, charges: NW_CHARGES });
  assert.equal(r.discountPercent, 25);
  assert.equal(r.amountCents, 56000);
});

test("Live monitor incidents use the demo time scale; preset ones do not", () => {
  const live = outage("2026-12-14T10:00:00Z", 1, "monitor"); // 1 real minute
  const r = calculate({ contract: northwind, incidents: [live], range: DEC, now: NOW, charges: NW_CHARGES, timeScale: 60 });
  assert.equal(r.downtimeMinutes, 60);
});

test("An outage crossing the month boundary counts only December's part", () => {
  const r = calculate({ contract: northwind, incidents: [outage("2026-11-30T23:30:00Z", 60)], range: DEC, now: NOW, charges: NW_CHARGES });
  assert.equal(r.downtimeMinutes, 30);
});

test("An ongoing short outage counts until it ends (minimum applies only once it's over)", () => {
  const ongoing = { _id: "x", startedAt: new Date("2026-12-19T23:57:00Z"), endedAt: null, source: "preset" };
  const r = calculate({ contract: kestrel, incidents: [ongoing], range: DEC, now: NOW, charges: KS_CHARGES });
  assert.equal(r.downtimeMinutes, 3);
  assert.equal(r.ongoingIncident, true);
});

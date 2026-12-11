// The SLA credit calculation as a pure function: no database, no Stripe, no clock.
// sla.service.js loads the inputs; test/calculation.test.js checks it against the answer key.
//
// Steps (PRD v2, section 7):
//   1. counted downtime: incidents clipped to the month, minus minutes inside maintenance windows,
//      minus outages shorter than the contract's minimum
//   2. charges: base fee, or base + usage, from the invoice that settles the month
//   3. percentage: tiered_percent (uptime compared UNROUNDED with each tier) or per_hour (full hours x %)
//   4. cap, then amount = percentage x charges

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const round = (n, d = 3) => Math.round(n * 10 ** d) / 10 ** d;
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// Minutes the time zone is ahead of UTC at that moment (e.g. Europe/Berlin in winter = 60)
function tzOffsetMinutes(date, timeZone) {
  if (!timeZone || timeZone === "UTC") return 0;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(date);
  const v = Object.fromEntries(parts.map((p) => [p.type, Number(p.value)]));
  return (Date.UTC(v.year, v.month - 1, v.day, v.hour, v.minute, v.second) - date.getTime()) / MIN;
}

function localToUtc(y, m, d, hh, mm, timeZone) {
  const guess = Date.UTC(y, m, d, hh, mm);
  return guess - tzOffsetMinutes(new Date(guess), timeZone) * MIN;
}

const dayIndex = (day) => (typeof day === "number" ? day : DAYS.indexOf(String(day).slice(0, 3).toLowerCase()));
const hhmm = (s) => String(s).split(":").map(Number);

function windowLabel(w) {
  const i = dayIndex(w.day);
  return `${DAY_NAMES[i] || w.day} ${w.start}-${w.end} ${w.timeZone || "UTC"}`;
}

// Every occurrence of the weekly maintenance windows that touches [from, to), merged, as UTC ms
function maintenanceIntervals(windows, from, to) {
  const out = [];
  for (const w of windows || []) {
    const wd = dayIndex(w.day);
    if (wd < 0) continue;
    const [sh, sm] = hhmm(w.start);
    const [eh, em] = hhmm(w.end);
    for (let t = from - 2 * DAY; t < to + DAY; t += DAY) {
      const d = new Date(t);
      const y = d.getUTCFullYear(), m = d.getUTCMonth(), day = d.getUTCDate();
      if (new Date(Date.UTC(y, m, day)).getUTCDay() !== wd) continue;
      const s = localToUtc(y, m, day, sh, sm, w.timeZone);
      let e = localToUtc(y, m, day, eh, em, w.timeZone);
      if (e <= s) e += DAY; // window crosses midnight
      if (e > from && s < to) out.push({ start: s, end: e, label: windowLabel(w) });
    }
  }
  out.sort((a, b) => a.start - b.start);
  const merged = [];
  for (const iv of out) {
    const last = merged[merged.length - 1];
    if (last && iv.start <= last.end) last.end = Math.max(last.end, iv.end);
    else merged.push({ ...iv });
  }
  return merged;
}

const overlap = (a0, a1, b0, b1) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

function matchTier(tiers, uptime) {
  const matches = (t) => (t.inclusive === false ? uptime < t.maxUptime : uptime <= t.maxUptime);
  return (tiers || []).filter(matches).sort((a, b) => b.discountPercent - a.discountPercent)[0] || null;
}

/**
 * @param contract  rule set (ruleType, tiers, perHour, chargesBasis, capPercent, exclusions, promisedUptime, currency)
 * @param incidents [{ _id, startedAt, endedAt, source }]
 * @param range     { start: Date, end: Date } of the month (end exclusive)
 * @param now       Date
 * @param charges   { baseCents, usageCents, usageQuantity?, source }
 * @param timeScale demo speed-up for live monitor incidents
 */
function calculate({ contract, incidents, range, now, charges, timeScale = 1 }) {
  const start = range.start.getTime();
  const end = range.end.getTime();
  const nowMs = now.getTime();
  const monthMinutes = (end - start) / MIN;
  const windows = maintenanceIntervals(contract.exclusions?.windows, start, end);
  const minOutage = contract.exclusions?.minOutageMinutes || 0;

  // 1. Counted downtime, incident by incident
  const list = incidents.map((i) => {
    const s = new Date(i.startedAt).getTime();
    const e = i.endedAt ? new Date(i.endedAt).getTime() : nowMs;
    const source = i.source || "monitor";
    const scale = source === "monitor" ? i.timeScale || timeScale : 1;
    const from = Math.max(s, start);
    const to = Math.min(e, end, nowMs);
    const inMonthMs = Math.max(0, to - from);
    const countedMinutes = (inMonthMs / MIN) * scale;
    const outageMinutes = (Math.max(0, Math.min(e, nowMs) - s) / MIN) * scale; // whole outage, for the minimum rule

    let chargeableMinutes = countedMinutes;
    let exclusion = null;
    if (i.endedAt && minOutage > 0 && outageMinutes < minOutage) {
      chargeableMinutes = 0;
      exclusion = { reason: "short_outage", text: `Lasted ${round(outageMinutes, 2)} min, under the ${minOutage}-minute minimum` };
    } else {
      const hits = windows.filter((w) => overlap(from, to, w.start, w.end) > 0);
      const inWindowMs = hits.reduce((sum, w) => sum + overlap(from, to, w.start, w.end), 0);
      if (inWindowMs > 0) {
        chargeableMinutes = ((inMonthMs - inWindowMs) / MIN) * scale;
        const label = [...new Set(hits.map((w) => w.label))].join(", ");
        exclusion = {
          reason: chargeableMinutes > 0 ? "partly_maintenance" : "maintenance",
          text: `${round((inWindowMs / MIN) * scale, 2)} min inside the maintenance window (${label})`,
        };
      }
    }
    return {
      id: i._id,
      startedAt: i.startedAt,
      endedAt: i.endedAt || null,
      ongoing: !i.endedAt,
      source,
      realMinutes: round(inMonthMs / MIN, 2),
      countedMinutes: round(countedMinutes, 2),
      excludedMinutes: round(countedMinutes - chargeableMinutes, 2),
      chargeableMinutes: round(chargeableMinutes, 2),
      exclusion,
    };
  });
  const downtimeMinutes = Math.min(monthMinutes, list.reduce((sum, i) => sum + i.chargeableMinutes, 0));
  const uptimeRaw = ((monthMinutes - downtimeMinutes) / monthMinutes) * 100;

  // 2. Charges the credit is a percentage of
  const basis = contract.chargesBasis === "base_and_usage" ? "base_and_usage" : "base";
  const baseCents = charges.baseCents || 0;
  const usageCents = charges.usageCents || 0;
  const chargesCents = basis === "base_and_usage" ? baseCents + usageCents : baseCents;

  // 3. Percentage
  const ruleType = contract.ruleType === "per_hour" ? "per_hour" : "tiered_percent";
  let percent = 0;
  let matchedTier = null;
  let fullHours = null;
  if (ruleType === "tiered_percent") {
    const t = matchTier(contract.tiers, uptimeRaw); // unrounded: 99.8999% is below 99.9%
    if (t) {
      matchedTier = { maxUptime: t.maxUptime, inclusive: t.inclusive !== false, discountPercent: t.discountPercent };
      percent = t.discountPercent;
    }
  } else {
    fullHours = Math.floor(downtimeMinutes / 60 + 1e-9);
    percent = fullHours * (contract.perHour?.percent || 0);
    if (contract.perHour?.maxPercent != null) percent = Math.min(percent, contract.perHour.maxPercent);
  }

  // 4. Cap, then amount
  const uncappedPercent = percent;
  const cap = contract.capPercent;
  const capApplied = cap != null && percent > cap;
  if (capApplied) percent = cap;
  const amountCents = Math.round((chargesCents * percent) / 100);

  const uptimePercent = round(uptimeRaw); // display only
  const chargesText = basis === "base_and_usage" ? `base ${baseCents} + usage ${usageCents}` : `base ${baseCents}`;
  const pctText =
    ruleType === "per_hour"
      ? `${fullHours} full hours x ${contract.perHour?.percent || 0}% = ${uncappedPercent}%`
      : matchedTier
        ? `uptime ${round(uptimeRaw, 5)}% is ${matchedTier.inclusive ? "at or below" : "below"} ${matchedTier.maxUptime}% -> ${uncappedPercent}%`
        : `uptime ${round(uptimeRaw, 5)}% matches no tier -> 0%`;

  return {
    ruleType,
    monthMinutes,
    downtimeMinutes: round(downtimeMinutes, 2),
    excludedMinutes: round(list.reduce((sum, i) => sum + i.excludedMinutes, 0), 2),
    uptimePercent,
    uptimeExact: uptimeRaw,
    incidents: list,
    ongoingIncident: list.some((i) => i.ongoing),
    promisedUptime: contract.promisedUptime ?? null,
    slaBreached: percent > 0 || (contract.promisedUptime != null && uptimeRaw < contract.promisedUptime),
    matchedTier,
    fullHours,
    perHour: ruleType === "per_hour" ? { percent: contract.perHour?.percent || 0, maxPercent: contract.perHour?.maxPercent ?? null } : null,
    charges: { basis, baseCents, usageCents, usageQuantity: charges.usageQuantity ?? null, chargesCents, source: charges.source || null },
    feeCents: chargesCents, // kept for older screens: what the percentage applies to
    uncappedPercent,
    capPercent: cap ?? null,
    capApplied,
    discountPercent: percent,
    amountCents,
    currency: contract.currency,
    formula:
      `downtime ${round(downtimeMinutes, 2)} min of ${monthMinutes}; ${pctText}` +
      `${capApplied ? `, capped at ${cap}%` : ""}; credit = (${chargesText}) x ${percent}% = ${amountCents}`,
  };
}

module.exports = { calculate, maintenanceIntervals, tzOffsetMinutes };

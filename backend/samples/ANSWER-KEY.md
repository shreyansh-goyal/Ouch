# Answer key for the sample contracts (PRD v2, section 10)

| Contract | ruleType | Charges basis | Tiers / per hour | Cap | Exclusions | Question cards expected |
|---|---|---|---|---|---|---|
| 01 Northwind (NW-001, USD) | tiered_percent | base_and_usage | below 99.9% -> 10%, below 99% -> 25% | 30% | none | none |
| 02 Brightwave (no ref, EUR) | per_hour | unclear ("monthly charges" undefined) | 5% per full hour, max 50% | none (max 50% per hour rule) | none | missing reference, base vs base + bandwidth (EUR 180 vs EUR 228 for 2 h), fee EUR 1,850 vs Stripe EUR 1,800, clause 7.3 unsupported |
| 03 Kestrel (KS-003, GBP) | tiered_percent | base | below 99.9% -> 10%, below 99.5% -> 20% | none | Sunday 02:00-04:00 UTC; outages < 5 min | none |

## Expected credits for the demo outages (December 2026, 44,640 minutes)

| Client | Outage | Calculation | Credit | Net invoice |
|---|---|---|---|---|
| Northwind | 45 min | 99.899% < 99.9% -> 10% of $2,240 | $224 | $2,016 |
| Brightwave | 2 h 30 min | 2 full hours x 5% = 10% of EUR 1,800 (base only, answered on the card) | EUR 180 | EUR 2,100 |
| Kestrel | 3-min blip + seeded Sunday 02:10-03:05 incident | both excluded -> 100% | GBP 0 | GBP 1,740 |

These cases are checked automatically by `npm test` (test/calculation.test.js).

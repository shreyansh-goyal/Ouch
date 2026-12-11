# Stripe sandbox setup for Ouch

This guide sets up a Stripe **sandbox** (test mode) as if it were your merchant's real
billing: three clients, each paying a monthly subscription. Ouch will later connect to
this account, link each contract to the right Stripe customer, and issue credit notes.

Everything here is **test mode only**. No real money moves.

> Ouch never creates plans, prices or subscriptions in the merchant's account. You set
> up the billing below by hand, the same way a real merchant already has it. Ouch only
> reads it and, after approval, adds credit notes.

---

## The three clients

| | Northwind Retail | Globex Logistics | Initech Health |
|---|---|---|---|
| Reference | `NW-001` | `GX-002` | `IH-003` |
| Billing email | billing@northwind-retail.test | accounts@globex-logistics.test | finance@initech-health.test |
| Monthly fee | $2,500.00 | $1,200.00 | $4,000.00 |
| Billed | In advance, monthly | In advance, monthly | In advance, monthly |
| Uptime promise | 99.9% | 99.5% | 99.95% |
| Remedy | Credit on next invoice | Refund to card | Credit on future invoices |
| Contract | [01-northwind-retail.md](contracts/01-northwind-retail.md) | [02-globex-logistics.md](contracts/02-globex-logistics.md) | [03-initech-health.md](contracts/03-initech-health.md) |

The three cover different cases on purpose: a clean contract, a refund contract with
"at or below" wording, and a complex contract with terms Ouch can't apply yet.

---

## Current sandbox (set up 2026-12-10)

The sandbox is an **India-registered** Stripe account, so the setup differs from the
dashboard steps below in three ways (handled by `npm run stripe:sandbox-setup` in
`backend/`):

- **No cards in the dashboard, no auto-charging:** India requires the cardholder to
  approve recurring card charges, which a script can't do. Subscriptions are therefore
  **billed by invoice** (due in 30 days) and the first invoices are marked **paid out of
  band**, as if paid by bank transfer.
- **Addresses are required:** USD charges are export transactions under Indian rules, so
  each customer needs a name and a non-Indian address.
- **No Search API:** Stripe's search endpoints are unavailable in this region; code must
  list and filter instead (Ouch's matching must do the same).

Consequence for testing: Globex's refund will be an **out-of-band refund** on the credit
note (recorded in Stripe, no card reversal), since no card was charged.

| Client | `ouch_ref` | Customer | Subscription | Price | First invoice |
|---|---|---|---|---|---|
| Northwind Retail Ltd | NW-001 | `cus_Vmjk1JtHJCYi5B` | `sub_1UlAXHSF3xKbOa5NKFlE9qzY` | `price_1UlACBSF3xKbOa5NVRrQfFay` | `in_1UlAXHSF3xKbOa5NvAPDYVXY` (paid) |
| Global Logistics Inc | GX-002 | `cus_Vmjl77TISEiXao` | `sub_1UlAXKSF3xKbOa5NbngSBM0g` | `price_1UlAENSF3xKbOa5NbMDaEqu7` | `in_1UlAXKSF3xKbOa5N3W5RrUip` (paid) |
| Initech Health Systems | IH-003 | `cus_Vmjm9CLzr508jz` | `sub_1UlAXNSF3xKbOa5N06agsWZz` | `price_1UlAENSF3xKbOa5NfJ77GRTX` | `in_1UlAXNSF3xKbOa5N0XCeFPkC` (paid) |

All three customers are inside the simulation (test clock) `clock_1UlAFuSF3xKbOa5NEn3MSRru`.
Note the Stripe name "Global Logistics Inc" differs from the contract's "Globex Logistics
Inc."; the `ouch_ref` still matches, which makes it a useful matching test.

---

## Steps in the Stripe dashboard

Menu names in the Stripe dashboard change from time to time. If a label below doesn't
match exactly, look for the closest one.

### 1. Open a sandbox
- In the Stripe dashboard, switch to a **sandbox** (or test mode). Create one if you
  don't have one, named for example `Ouch merchant demo`.
- Check the banner shows you are in a sandbox / test mode before continuing.

### 2. Create a test clock (recommended)
A test clock lets you jump a month ahead in seconds, so we can see the next invoice and
the credit applied to it without waiting a real month.
- Go to **Billing → Test clocks** (sometimes under **Developers** or **Simulations**).
- Create a clock named `Ouch demo clock`, set to **today**.
- Customers must be **created inside this clock** (next step). A customer created
  outside a clock can't be moved into one later.

If you skip the clock, everything still works; you just can't fast-forward time.

### 3. Create one product with three prices
- Go to **Product catalog → Add product**.
- Name: `User API service`.
- Add three **recurring, monthly** prices in **USD**:

| Price nickname | Amount |
|---|---|
| Northwind monthly | 2,500.00 |
| Globex monthly | 1,200.00 |
| Initech monthly | 4,000.00 |

### 4. Create the three customers (inside the test clock)
From the test clock page, add each customer, so they belong to the clock:

| Name | Email | Metadata key `ouch_ref` |
|---|---|---|
| Northwind Retail Ltd. | billing@northwind-retail.test | `NW-001` |
| Globex Logistics Inc. | accounts@globex-logistics.test | `GX-002` |
| Initech Health Systems | finance@initech-health.test | `IH-003` |

Add the **metadata** `ouch_ref` on each customer (Customer → Metadata → Add). The same
reference is written in each contract, so Ouch can match contract → Stripe customer
exactly instead of guessing from names.

### 5. Give each customer a test card
- Open each customer → **Payment methods → Add**.
- Use Stripe's published test card **4242 4242 4242 4242**, any future expiry date, any
  CVC, any postcode.
- Set it as the **default** payment method.

### 6. Create a subscription for each customer
For each customer: **Create subscription** →
- Price: that customer's monthly price from step 3.
- Billing: **charge automatically**.
- Start: today (the clock's current time).
- Leave trials, coupons and discounts empty.

Stripe immediately creates and pays the first invoice for each subscription.

### 7. Check
- **Billing → Invoices** shows three **paid** invoices: $2,500, $1,200 and $4,000.
- Each customer shows one **active** subscription.

### 8. Write down the IDs
Copy these into a note and share them with me. IDs are not secret:

| Client | Customer ID (`cus_…`) | Subscription ID (`sub_…`) | Price ID (`price_…`) |
|---|---|---|---|
| Northwind | | | |
| Globex | | | |
| Initech | | | |

**Never share secret keys** (`sk_…`, `rk_…`) in chat. When a key is needed it goes into
the backend `.env` file, which you edit yourself.

---

## Later: the Ouch side of Stripe Connect

Not needed yet. When we build the "Connect Stripe" button, Ouch needs **its own** Stripe
account (separate from the merchant sandbox above) with:
- **Connect** enabled, in test mode, with OAuth turned on.
- A **redirect URL** pointing at the deployed Ouch backend, so it needs a public HTTPS
  address first.
- Its own test **secret key** and the Connect **client ID**, both put in `.env` by you.

The merchant (the sandbox above) then clicks "Connect Stripe" in Ouch and approves access.

---

## Checking the contract agent

When we run the agent on each contract, it should return these rules. Anything
different means the agent misread the contract.

| | Northwind | Globex | Initech |
|---|---|---|---|
| Customer name | Northwind Retail Ltd. | Globex Logistics Inc. | Initech Health Systems |
| Monthly fee | 2500 USD | 1200 USD | 4000 USD |
| Promised uptime | 99.9 | 99.5 | 99.95 |
| Tiers | below 99.9 → 10%<br>below 99.0 → 25% | at or below 99.0 → 5%<br>at or below 98.0 → 15% | below 99.95 → 10%<br>below 99.5 → 20%<br>below 99.0 → 30% |
| Outcome | credit | refund | credit |
| Billing timing | advance | advance | advance |
| Ambiguities expected | none | none (maybe a note that 99.0–99.5% breaches with no refund) | maintenance-window exclusion, 30% credit cap, 30-day claim deadline |

Note the tier wording: Northwind and Initech say **"below"** (strictly less than), Globex
says **"drops to … or lower"** (at or below). The agent must get this difference right.

**Known Ouch limits** for Initech: Ouch does not yet subtract maintenance windows, apply
credit caps or track claim deadlines. The agent should flag them, and you decide by hand.

---

## Worked example: one bad month

Suppose an outage pushes the month's uptime to **98.7%** for the User API, which all
three contracts monitor:

| Client | Matching tier | Credit | Given as |
|---|---|---|---|
| Northwind | below 99.0% → 25% | $2,500 × 25% = **$625.00** | Credit on next invoice |
| Globex | at or below 99.0% → 5% (not ≤ 98.0%) | $1,200 × 5% = **$60.00** | Refund to card |
| Initech | below 99.0% → 30% (within the 30% cap) | $4,000 × 30% = **$1,200.00** | Credit on future invoices |

In Stripe this becomes:
- **Northwind:** a credit note of $625 on the paid invoice for that month, added to the
  customer's credit balance. The next invoice (advance the test clock one month) is
  reduced by $625.
- **Globex:** a credit note of $60 on that month's paid invoice, refunded to the test
  card.
- **Initech:** a credit note of $1,200 added to the credit balance, used against the
  next invoice.

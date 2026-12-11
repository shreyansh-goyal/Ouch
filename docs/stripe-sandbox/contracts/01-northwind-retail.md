# Service Agreement — Northwind Retail

**Provider:** the Provider (our company)
**Customer:** Northwind Retail Ltd.
**Customer billing email:** billing@northwind-retail.test
**Customer reference:** NW-001

## 1. Service
The Provider operates the User API, available at
https://health-check-server-production.up.railway.app/health

## 2. Fees
The Customer pays **USD 2,500.00 per month**. Fees are invoiced **in advance** on the
first day of each monthly billing period and charged to the Customer's card on file.

## 3. Service level
The Provider commits to **99.9% monthly availability** of the User API, measured as the
percentage of time in each calendar month during which the health endpoint responds
successfully.

## 4. Service credits
If monthly availability falls short of the commitment, the Customer receives a service
credit calculated as a percentage of that month's fee:

| Monthly availability | Credit |
|---|---|
| Below 99.9% | 10% of the monthly fee |
| Below 99.0% | 25% of the monthly fee |

Only the single highest applicable credit applies in a given month.

## 5. How credits are given
Service credits are **applied to the Customer's next invoice**. Credits are not
refundable as cash.

import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api.js";

const SAMPLE = `SERVICE LEVEL AGREEMENT
Nimbus Datacenter commits to 99.9% monthly availability of the Customer's dedicated servers.
Customer: Northwind Retail Ltd. (customer reference NW-001, billing email billing@northwind-retail.test).
Fees: USD 2,500 per month, invoiced in advance on the 1st of each month.
Service credits: if monthly availability falls below 99.9%, Customer receives a credit of 10% of the monthly fee;
below 99.0%, 25% of the monthly fee. Credits are applied to the next invoice and are not refundable as cash.`;

const outcomeLabel = { credit: "Credit toward next bill", refund: "Refund to card", unspecified: "Not stated" };

export default function Agent() {
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [rules, setRules] = useState(null); // editable copy of what the agent proposed
  const [notes, setNotes] = useState(null); // ambiguities + summary, read-only
  const [customers, setCustomers] = useState([]); // only to say whether the customer is new to Ouch
  const [stripe, setStripe] = useState(null); // is this customer billed in Stripe?
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    api("GET", "/customers").then(setCustomers).catch((e) => setError(e.message));
  }, []);

  async function analyze() {
    setBusy(true);
    setError("");
    setRules(null);
    setStripe(null);
    try {
      const { rules: r, stripe: s } = await api("POST", "/contracts/extract", { text });
      setStripe(s);
      setNotes({
        summary: r.summary,
        ambiguities: r.ambiguities,
        customerName: r.customerName,
        customerReference: r.customerReference,
        billingEmail: r.billingEmail,
        billingTiming: r.billingTiming,
        measurementPeriod: r.measurementPeriod,
      });
      setRules({
        fee: r.monthlyFee ?? "",
        currency: (r.currency || "usd").toLowerCase(),
        promisedUptime: r.promisedUptime ?? "",
        outcome: r.outcome === "refund" ? "refund" : "credit",
        outcomeStated: r.outcome !== "unspecified",
        billingTiming: r.billingTiming,
        tiers: r.tiers.map((t) => ({ maxUptime: t.threshold, inclusive: t.inclusive, discountPercent: t.discountPercent })),
      });
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  // Run the Stripe check again, e.g. after creating the customer or invoice in Stripe
  async function recheckStripe() {
    setChecking(true);
    setError("");
    try {
      const fee = Math.round(Number(rules.fee) * 100);
      setStripe(
        await api("POST", "/contracts/check-stripe", {
          ...(notes.customerReference ? { ref: notes.customerReference } : {}),
          currency: rules.currency,
          ...(fee > 0 ? { feeCents: fee } : {}),
        })
      );
    } catch (e) {
      setError(e.message);
    } finally {
      setChecking(false);
    }
  }

  const existing = notes?.customerReference && customers.find((c) => c.ref === notes.customerReference);
  const saveAs = existing ? existing.name : notes?.customerName || stripe?.customer?.name || notes?.customerReference;

  const setRule = (k) => (e) => setRules({ ...rules, [k]: e.target.value });
  const setTier = (i, k, v) => setRules({ ...rules, tiers: rules.tiers.map((t, j) => (j === i ? { ...t, [k]: v } : t)) });

  async function save() {
    setError("");
    try {
      await api("POST", "/contracts", {
        customerReference: notes.customerReference,
        ...(notes.customerName ? { customerName: notes.customerName } : {}),
        feeCents: Math.round(Number(rules.fee) * 100),
        currency: rules.currency,
        promisedUptime: Number(rules.promisedUptime),
        outcome: rules.outcome,
        billingTiming: rules.billingTiming,
        tiers: rules.tiers.map((t) => ({ maxUptime: Number(t.maxUptime), inclusive: Boolean(t.inclusive), discountPercent: Number(t.discountPercent) })),
        sourceText: text,
        ...(notes.billingEmail ? { billingEmail: notes.billingEmail } : {}),
      });
      navigate("/setup");
    } catch (e) {
      setError(e.message);
    }
  }

  const canSave = rules && stripe?.ok && notes.customerReference && Number(rules.fee) > 0 && rules.promisedUptime !== "";
  const money = (cents, cur) => `${cur.toUpperCase()} ${(cents / 100).toFixed(2)}`;

  return (
    <>
      <h2>Contract agent</h2>
      <p className="muted">Paste a contract. The agent reads the uptime promise and the credit rules; you check them before anything is saved.</p>

      <div className="card">
        <textarea rows={9} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste the contract or SLA text here…" />
        <div className="row">
          <button onClick={analyze} disabled={busy || text.trim().length < 20}>{busy ? "Reading contract…" : "Analyze contract"}</button>
          <button className="link" onClick={() => setText(SAMPLE)}>Use a sample contract</button>
        </div>
      </div>

      {error && <p className="error">{error}</p>}

      {rules && (
        <>
          <div className="card">
            <h3>What the agent found</h3>
            <p>{notes.summary}</p>
            <p className="muted">
              Customer in contract: <b>{notes.customerName || "not stated"}</b> · Reference:{" "}
              <b>{notes.customerReference || "not stated"}</b> · Billing email: <b>{notes.billingEmail || "not stated"}</b>
            </p>
            {!notes.customerReference && !notes.billingEmail && (
              <p className="error">No customer reference or billing email found. This contract can't be matched to a Stripe customer automatically.</p>
            )}
            {notes.ambiguities.length > 0 ? (
              <div className="warnbox">
                <b>Check these before saving:</b>
                <ul>{notes.ambiguities.map((a, i) => <li key={i}>{a}</li>)}</ul>
              </div>
            ) : (
              <p className="muted">No ambiguities found.</p>
            )}
          </div>

          <div className="card">
            <h3>Stripe check</h3>
            {stripe?.ok ? (
              <div className="okbox">
                <b>✓ Found in Stripe:</b> {stripe.customer.name || stripe.customer.id}
                {stripe.customer.email ? ` (${stripe.customer.email})` : ""} · <code>{stripe.customer.id}</code>
                <ul>
                  {stripe.billing.subscriptions.map((s) => (
                    <li key={s.id}>Subscription {s.id} · {s.status} · {money(s.amountCents, s.currency)}</li>
                  ))}
                  {stripe.billing.invoices.map((i) => (
                    <li key={i.id}>Invoice {i.number || i.id} · {i.status} · {money(i.amountCents, i.currency)}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="error">
                <b>Can't continue:</b> {stripe?.problem || "Stripe hasn't been checked."}
              </p>
            )}
            {stripe?.warning && <div className="warnbox">{stripe.warning}</div>}
            <button className="link" onClick={recheckStripe} disabled={checking}>
              {checking ? "Checking Stripe…" : "Check Stripe again"}
            </button>
          </div>

          <div className="card">
            <h3>Rules to save (edit if needed)</h3>
            <div className="grid">
              <label>Monthly fee<input type="number" min="0.01" step="0.01" value={rules.fee} onChange={setRule("fee")} /></label>
              <label>Currency<input value={rules.currency} onChange={setRule("currency")} maxLength={3} /></label>
              <label>Promised uptime %<input type="number" step="0.01" value={rules.promisedUptime} onChange={setRule("promisedUptime")} /></label>
              <label>When the promise is missed
                <select value={rules.outcome} onChange={setRule("outcome")}>
                  <option value="credit">{outcomeLabel.credit}</option>
                  <option value="refund">{outcomeLabel.refund}</option>
                </select>
              </label>
            </div>
            {!rules.outcomeStated && <p className="muted">The contract doesn't say refund or credit. Defaulted to credit.</p>}

            <h4>Discount tiers</h4>
            {rules.tiers.length === 0 && <p className="muted">No percentage tiers found.</p>}
            {rules.tiers.map((t, i) => (
              <div className="row wrap" key={i}>
                <span>If uptime is</span>
                <select value={t.inclusive ? "le" : "lt"} onChange={(e) => setTier(i, "inclusive", e.target.value === "le")}>
                  <option value="lt">below</option>
                  <option value="le">at or below</option>
                </select>
                <input className="short" type="number" step="0.01" value={t.maxUptime} onChange={(e) => setTier(i, "maxUptime", e.target.value)} />
                <span>% → discount</span>
                <input className="short" type="number" step="0.01" value={t.discountPercent} onChange={(e) => setTier(i, "discountPercent", e.target.value)} />
                <span>%</span>
                <button className="link" onClick={() => setRules({ ...rules, tiers: rules.tiers.filter((_, j) => j !== i) })}>Remove</button>
              </div>
            ))}
            <button className="link" onClick={() => setRules({ ...rules, tiers: [...rules.tiers, { maxUptime: "", inclusive: false, discountPercent: "" }] })}>+ Add tier</button>

            <div className="row">
              <button onClick={save} disabled={!canSave}>Save contract</button>
              {canSave && (
                <span className="muted">
                  Saves for <b>{saveAs}</b> ({notes.customerReference}){existing ? "" : ", added to Ouch as a new customer"}.
                </span>
              )}
              {!canSave && (
                <span className="muted">
                  {stripe?.ok ? "Fill fee and promised uptime." : "The customer has to be found in Stripe first (see Stripe check)."}
                </span>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}

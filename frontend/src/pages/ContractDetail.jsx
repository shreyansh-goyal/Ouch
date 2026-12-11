import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, money, fmtDate, poll } from "../api.js";
import { StatusBadge } from "./Dashboard.jsx";

const modeLabel = {
  credit_amount: "added to the customer's Stripe balance (reduces the next invoice)",
  refund_amount: "refunded to the customer's card",
  out_of_band_amount: "recorded as refunded outside Stripe (the invoice was paid outside Stripe)",
};

export default function ContractDetail() {
  const { id, month } = useParams();
  const [c, setC] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Keep refreshing: new downtime can raise what is owed even after an approval
  useEffect(
    () =>
      poll(() => {
        if (busy) return;
        api("GET", `/contracts/${id}/credits/${month}`)
          .then(setC)
          .catch((e) => setError(e.message));
      }, 3000),
    [id, month, busy]
  );

  async function approve() {
    const what = c.outcome === "refund" ? "refund" : "credit";
    const extra = c.creditedCents > 0 ? ` (${money(c.amountCents, c.currency)} owed minus ${money(c.creditedCents, c.currency)} already credited)` : "";
    if (!window.confirm(`Approve a ${what} of ${money(c.remainingCents, c.currency)}${extra} for ${c.customer?.name} (${month})?\nThis creates a credit note in Stripe and cannot be undone.`)) return;
    setBusy(true);
    setError("");
    try {
      setC(await api("POST", `/contracts/${id}/credits/${month}/approve`));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (error && !c) return <p className="error">{error}</p>;
  if (!c) return <p className="muted">Loading…</p>;

  const approvals = c.approvals || [];
  // Something left to approve: money still owed, or a month that ended with nothing owed and isn't closed yet
  const pending = c.remainingCents > 0 || (approvals.length === 0 && c.periodComplete);
  const monthOpen = !c.periodComplete && !c.allowEarlyApproval;
  const canApprove = pending && !c.ongoingIncident && !monthOpen;
  const why = !pending ? (approvals.length === 0 && c.amountCents === 0 ? "Nothing is owed so far this month." : "")
    : c.ongoingIncident ? "The server is still down. Approve once it's back up."
    : monthOpen ? "The month is not over yet."
    : "";

  return (
    <>
      <p><Link to="/">← Back</Link></p>
      <div className="row between">
        <h2>{c.customer?.name} <span className="muted">· {c.customer?.ref} · {month}</span></h2>
        <StatusBadge credit={c} />
      </div>

      <div className="stats">
        <div className="card stat"><span className="muted">Uptime (promised {c.promisedUptime}%)</span><b className={c.slaBreached ? "bad" : ""}>{c.uptimePercent}%</b></div>
        <div className="card stat"><span className="muted">Downtime</span><b>{c.downtimeMinutes} min</b></div>
        <div className="card stat"><span className="muted">{c.outcome === "refund" ? "Refund" : "Credit"} owed this month</span><b>{money(c.amountCents, c.currency)}</b></div>
        {c.creditedCents > 0 && (
          <div className="card stat"><span className="muted">Already credited · still to credit</span><b>{money(c.creditedCents, c.currency)} · <span className={c.remainingCents > 0 ? "bad" : ""}>{money(c.remainingCents, c.currency)}</span></b></div>
        )}
      </div>

      <div className="card">
        <h3>How this was calculated</h3>
        <ol className="calc">
          <li>
            Downtime this month: <b>{c.downtimeMinutes} min</b> out of {c.monthMinutes} min
            {c.timeScale !== 1 && <span className="muted"> (demo speed ×{c.timeScale})</span>}
          </li>
          <li>Uptime = ({c.monthMinutes} − {c.downtimeMinutes}) ÷ {c.monthMinutes} = <b>{c.uptimePercent}%</b></li>
          <li>Contract promises <b>{c.promisedUptime}%</b> → {c.slaBreached ? <b className="bad">promise broken</b> : "promise kept"}</li>
          <li>
            {c.matchedTier
              ? <>Uptime is {c.matchedTier.inclusive === false ? "below" : "at or below"} <b>{c.matchedTier.maxUptime}%</b> → <b>{c.matchedTier.discountPercent}%</b> of the fee</>
              : "No tier matched → 0%"}
          </li>
          <li>{money(c.feeCents, c.currency)} × {c.discountPercent}% = <b>{money(c.amountCents, c.currency)}</b></li>
          {c.creditedCents > 0 && (
            <li>Already credited {money(c.creditedCents, c.currency)} → still to credit <b>{money(c.remainingCents, c.currency)}</b></li>
          )}
          <li>Given as: <b>{c.outcome === "refund" ? "refund" : "credit toward the next bill"}</b></li>
        </ol>
      </div>

      <div className="card">
        <h3>Incidents</h3>
        {c.incidents.length === 0 ? <p className="muted">No downtime this month.</p> : (
          <table>
            <thead><tr><th>Down at</th><th>Back up at</th><th>Real duration</th><th>Counted</th></tr></thead>
            <tbody>
              {c.incidents.map((i) => (
                <tr key={i.id}>
                  <td>{fmtDate(i.startedAt)}</td>
                  <td>{i.ongoing ? <b className="bad">still down</b> : fmtDate(i.endedAt)}</td>
                  <td>{i.realMinutes} min</td>
                  <td>{i.countedMinutes} min</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {approvals.length > 0 && (
        <div className={`card ${c.remainingCents > 0 ? "warnbox" : "okbox"}`}>
          <h3>Approvals</h3>
          {c.remainingCents > 0 && (
            <p>
              <b>More downtime since the last approval raised what is owed.</b> Approve again to credit the difference of{" "}
              <b>{money(c.remainingCents, c.currency)}</b>.
            </p>
          )}
          <table>
            <thead><tr><th>#</th><th>Approved</th><th>Uptime</th><th>Owed then</th><th>Credited</th><th>Stripe credit note</th></tr></thead>
            <tbody>
              {approvals.map((a) => (
                <tr key={a.sequence}>
                  <td>{a.sequence}</td>
                  <td>{fmtDate(a.approvedAt)}</td>
                  <td>{a.uptimePercent}% <span className="muted">({a.discountPercent}%)</span></td>
                  <td>{money(a.owedTotalCents, c.currency)}</td>
                  <td><b>{money(a.amountCents, c.currency)}</b></td>
                  <td>
                    {a.stripe?.creditNoteId ? (
                      <>
                        <b>{a.stripe.creditNoteNumber}</b> <span className="muted">({a.stripe.creditNoteId})</span>
                        <div className="muted">{modeLabel[a.stripe.mode] || a.stripe.mode}</div>
                      </>
                    ) : <span className="muted">nothing owed, nothing sent</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {error && <p className="error">{error}</p>}
      {(pending || why) && (
        <div className="row">
          <button onClick={approve} disabled={!canApprove || busy}>
            {busy ? "Creating credit note in Stripe…" : `Approve ${approvals.length ? "additional " : ""}${c.outcome === "refund" ? "refund" : "credit"}${c.remainingCents > 0 ? ` of ${money(c.remainingCents, c.currency)}` : ""}`}
          </button>
          {why && <span className="muted">{why}</span>}
          {!c.periodComplete && c.allowEarlyApproval && canApprove && <span className="muted">Demo mode: approving before the month ends.</span>}
        </div>
      )}
    </>
  );
}

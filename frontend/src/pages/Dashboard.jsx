import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, money, thisMonth, fmtDate, poll } from "../api.js";

export function StatusBadge({ credit }) {
  if (credit.ongoingIncident) return <span className="badge bad-badge">Server down</span>;
  if (credit.status === "additional_owed") return <span className="badge pending">More owed</span>;
  if (credit.status === "approved") return <span className="badge ok">Approved</span>;
  if (credit.amountCents > 0) return <span className="badge pending">Credit owed</span>;
  if (!credit.periodComplete) return <span className="badge warn">Month in progress</span>;
  return <span className="badge">Nothing owed</span>;
}

// Live state of every customer's server, from the simulator's events
function Servers() {
  const [data, setData] = useState(null);
  useEffect(() => poll(() => api("GET", "/incidents").then(setData).catch(() => {}), 2000), []);
  if (!data) return null;
  return (
    <div className="card">
      <div className="row between">
        <h3>Servers</h3>
        {data.timeScale !== 1 && <span className="muted">Demo speed: 1 real minute counts as {data.timeScale} minutes</span>}
      </div>
      <div className="servers">
        {data.servers.filter((s) => s.ref).map((s) => (
          <div key={s.customerId} className={`server ${s.down ? "down" : "up"}`}>
            <span className="dot" /> <b>{s.name}</b> <span className="muted">{s.ref}</span>
            <span className="state">{s.down ? "DOWN" : "Up"}</span>
          </div>
        ))}
      </div>
      {data.incidents.length > 0 && (
        <details>
          <summary className="muted">Latest incidents</summary>
          <table>
            <thead><tr><th>Customer</th><th>Down at</th><th>Back up at</th></tr></thead>
            <tbody>
              {data.incidents.slice(0, 10).map((i) => (
                <tr key={i.id}>
                  <td>{i.customer?.name}</td>
                  <td>{fmtDate(i.startedAt)}</td>
                  <td>{i.ongoing ? <b className="bad">still down</b> : fmtDate(i.endedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}

export default function Dashboard() {
  const [month, setMonth] = useState(thisMonth());
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setRows(null);
    setError("");
    return poll(() => api("GET", `/credits?month=${month}`).then(setRows).catch((e) => setError(e.message)), 3000);
  }, [month]);

  const owed = (rows || []).reduce((s, r) => s + (r.remainingCents || 0), 0);
  const toApprove = (rows || []).filter((r) => r.remainingCents > 0).length;

  return (
    <>
      <Servers />

      <div className="row between">
        <h2>Downtime &amp; credits</h2>
        <label className="inline">Month <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></label>
      </div>

      {error && <p className="error">{error}</p>}
      {!rows && !error && <p className="muted">Loading…</p>}

      {rows && (
        <>
          <div className="stats">
            <div className="card stat"><span className="muted">Contracts</span><b>{rows.length}</b></div>
            <div className="card stat"><span className="muted">Credits to approve</span><b>{toApprove}</b></div>
            <div className="card stat"><span className="muted">Still to credit this month</span><b>{rows.length ? money(owed, rows[0].currency) : "-"}</b></div>
          </div>

          {rows.length === 0 ? (
            <p className="card">No contracts yet. Add one with the <Link to="/agent">Contract agent</Link>.</p>
          ) : (
            <div className="card table-wrap">
              <table>
                <thead>
                  <tr><th>Customer</th><th>Promised</th><th>Uptime</th><th>Downtime</th><th>Discount</th><th>Owed</th><th>Status</th><th></th></tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.contractId}>
                      <td>{r.customer?.name} <span className="muted">{r.customer?.ref}</span></td>
                      <td>{r.promisedUptime != null ? `${r.promisedUptime}%` : r.ruleType === "per_hour" ? "per hour" : "—"}</td>
                      <td className={r.slaBreached ? "bad" : ""}>{r.uptimePercent}%</td>
                      <td>{r.downtimeMinutes} min</td>
                      <td>{r.discountPercent}%</td>
                      <td>
                        <b>{money(r.amountCents, r.currency)}</b> <span className="muted">{r.amountCents > 0 ? r.outcome : ""}</span>
                        {r.creditedCents > 0 && (
                          <div className="muted">
                            {money(r.creditedCents, r.currency)} credited{r.remainingCents > 0 ? `, ${money(r.remainingCents, r.currency)} to go` : ""}
                          </div>
                        )}
                      </td>
                      <td><StatusBadge credit={r} /></td>
                      <td><Link to={`/contracts/${r.contractId}/${month}`}>Review</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
}

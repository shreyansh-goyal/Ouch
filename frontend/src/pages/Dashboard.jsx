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

const PRESETS = [
  { minutes: 45, label: "45-min outage" },
  { minutes: 150, label: "2.5-hour outage" },
  { minutes: 3, label: "3-min blip" },
];

// Live state of every customer's server (from monitoring events), with preset outage buttons for demos
function Servers() {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const load = () => api("GET", "/incidents").then(setData).catch(() => {});
  useEffect(() => poll(load, 2000), []);

  async function preset(s, p) {
    setBusy(`${s.customerId}-${p.minutes}`);
    setMsg("");
    try {
      await api("POST", "/incidents/preset", { customerId: s.customerId, minutes: p.minutes });
      setMsg(`${s.name}: ${p.label} recorded`);
      load();
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusy("");
    }
  }

  if (!data) return null;
  return (
    <div className="card">
      <div className="row between">
        <h3>Servers <span className="muted" style={{ fontWeight: 400, fontSize: ".85rem" }}>live from the datacenter's monitoring and meters</span></h3>
        {data.timeScale !== 1 && <span className="muted">Live outages from monitoring run at demo speed: 1 real minute counts as {data.timeScale} minutes</span>}
      </div>
      <div className="servers">
        {data.servers.filter((s) => s.ref).map((s) => (
          <div key={s.customerId} className={`server ${s.down ? "down" : "up"}`}>
            <div>
              <span className="dot" /> <b>{s.name}</b>
              <span className="state">{s.down ? "DOWN" : "UP"}</span>
            </div>
            <div className="gb">
              <span className={`badge ${s.kind === "portal" ? "portal" : "contract"}`}>{s.kind === "portal" ? "Portal" : "Enterprise"}</span>{" "}
              {s.ref} · {s.racks} rack{s.racks > 1 ? "s" : ""} · {Math.round(s.monthGb).toLocaleString()} GB this month
            </div>
            <div className="presets">
              {PRESETS.map((p) => (
                <button key={p.minutes} className="small" disabled={s.down || !!busy} onClick={() => preset(s, p)}>
                  {busy === `${s.customerId}-${p.minutes}` ? "…" : p.label}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      {msg && <p className="muted">{msg}</p>}
      {data.incidents.length > 0 && (
        <details>
          <summary className="muted">Latest incidents</summary>
          <table>
            <thead><tr><th>Customer</th><th>Down at</th><th>Back up at</th><th>Source</th></tr></thead>
            <tbody>
              {data.incidents.slice(0, 10).map((i) => (
                <tr key={i.id}>
                  <td>{i.customer?.name}</td>
                  <td>{fmtDate(i.startedAt)}</td>
                  <td>{i.ongoing ? <b className="bad">still down</b> : fmtDate(i.endedAt)}</td>
                  <td className="muted">{i.source}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}

// Reset demo: reruns the seed (fresh Stripe customers and test clocks, Northwind and Kestrel contracts saved)
function ResetDemo() {
  const [job, setJob] = useState(null);
  useEffect(() => poll(() => api("GET", "/demo/reset").then(setJob).catch(() => {}), 2000), []);
  async function reset() {
    if (!window.confirm("Reset the demo? This deletes all contracts, incidents and credits in Ouch and creates fresh Stripe test customers. It takes about a minute.")) return;
    try {
      setJob(await api("POST", "/demo/reset"));
    } catch (e) {
      setJob({ state: "failed", log: [e.message] });
    }
  }
  const running = job?.state === "running";
  return (
    <span className="row">
      <button className="link" onClick={reset} disabled={running}>{running ? "Resetting demo…" : "Reset demo"}</button>
      {running && (
        <span className="muted">
          {Math.round((Date.now() - new Date(job.startedAt)) / 1000)}s · {(job.log || []).filter((l) => !l.startsWith(" ")).slice(-1)[0] || "Starting"} (takes about 1.5 min)
        </span>
      )}
      {job?.state === "failed" && <span className="error" title={(job.log || []).join("\n")}>Reset failed: {(job.log || []).slice(-1)[0]}</span>}
      {job?.state === "done" && job.finishedAt && Date.now() - new Date(job.finishedAt) < 60000 && <span className="muted">Demo reset.</span>}
    </span>
  );
}

// Close month: moves every client's Stripe test clock into next month, so Stripe issues and charges
// the next invoice (next month's base, this month's bandwidth, the approved SLA credit).
function CloseMonth({ month }) {
  const [job, setJob] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => poll(() => api("GET", "/month/close").then(setJob).catch(() => {}), 2000), []);

  async function start(force = false) {
    setError("");
    try {
      setJob(await api("POST", "/month/close", { month, force }));
    } catch (e) {
      if (e.data?.code === "unapproved") {
        const list = e.data.unapproved.map((u) => `${u.customer} (${u.ref}): ${money(u.remainingCents, u.currency)}`).join("\n");
        if (window.confirm(`These credits are not approved yet and won't be on the invoice:\n${list}\n\nClose the month anyway?`)) return start(true);
        return;
      }
      setError(e.message);
    }
  }

  const running = job?.state === "running";
  const seconds = job?.startedAt ? Math.round(((job.finishedAt ? new Date(job.finishedAt) : new Date()) - new Date(job.startedAt)) / 1000) : 0;
  return (
    <div className={`card ${job?.state === "done" ? "okbox" : ""}`}>
      <div className="row between">
        <h3>Month end</h3>
        <button onClick={() => start(false)} disabled={running}>{running ? "Closing…" : `Close ${month}`}</button>
      </div>
      <p className="muted">
        Moves each client's Stripe test clock to the 1st of next month. Stripe then issues the next invoice
        (next month's base fee, this month's bandwidth, minus the approved SLA credit) and charges the card.
      </p>
      {error && <p className="error">{error}</p>}
      {running && <p><b>{job.step}…</b> <span className="muted">{seconds}s (Stripe takes a minute or two)</span></p>}
      {job?.state === "failed" && <p className="error">Close month failed: {job.error}</p>}
      {job?.state === "done" && (
        <>
          <p><b>Invoices issued and charged</b> <span className="muted">in {seconds}s</span></p>
          <table>
            <thead><tr><th>Client</th><th>Invoice</th><th>SLA credit</th><th>Total charged</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {job.invoices.map((i) => (
                <tr key={i.number || i.ref}>
                  <td>{i.customer} <span className="muted">{i.ref}</span></td>
                  <td>{i.number}</td>
                  <td>{i.creditCents ? money(i.creditCents, i.currency) : <span className="muted">none</span>}</td>
                  <td><b>{money(i.paidCents || i.totalCents, i.currency)}</b></td>
                  <td><span className={`badge ${i.status === "paid" ? "ok" : "warn"}`}>{i.status}</span></td>
                  <td>{i.hostedInvoiceUrl && <a href={i.hostedInvoiceUrl} target="_blank" rel="noreferrer">View Stripe invoice</a>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

// Totals per currency, e.g. "$224.00 + €180.00"
function totals(rows, field) {
  const by = {};
  for (const r of rows) if (r[field] > 0) by[r.currency] = (by[r.currency] || 0) + r[field];
  const parts = Object.entries(by).map(([cur, cents]) => money(cents, cur));
  return parts.length ? parts.join(" + ") : "none";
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

  const toApprove = (rows || []).filter((r) => r.remainingCents > 0).length;

  return (
    <>
      <div className="page-head">
        <div>
          <h2>Overview</h2>
          <p className="muted">Every client's uptime, bandwidth and SLA credit this month, and the invoices they land on.</p>
        </div>
      </div>
      <Servers />

      <div className="row between">
        <h3 style={{ margin: 0 }}>SLA credits</h3>
        <ResetDemo />
        <label className="inline">Month <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></label>
      </div>

      {error && <p className="error">{error}</p>}
      {!rows && !error && <p className="muted">Loading…</p>}

      {rows && (
        <>
          <div className="stats">
            <div className="card stat"><span className="muted">Contracts</span><b>{rows.length}</b></div>
            <div className="card stat"><span className="muted">Credits to approve</span><b>{toApprove}</b></div>
            <div className="card stat"><span className="muted">Still to credit this month</span><b>{totals(rows, "remainingCents")}</b></div>
          </div>

          {rows.length === 0 ? (
            <p className="card">No contracts yet. Add one with the <Link to="/agent">Contract agent</Link>.</p>
          ) : (
            <div className="card table-wrap">
              <table>
                <thead>
                  <tr><th>Customer</th><th>Promised</th><th>Uptime</th><th>Downtime</th><th>Discount</th><th>Owed</th><th>Status</th><th>Invoice</th><th></th></tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.contractId}>
                      <td><b>{r.customer?.name}</b> <span className={`badge ${r.customer?.kind === "portal" ? "portal" : "contract"}`}>{r.plan === "standard" ? "Standard SLA" : "Custom SLA"}</span><br /><span className="muted">{r.customer?.ref}</span></td>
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
                      <td>
                        {r.invoice?.status === "upcoming" ? (
                          <span className="muted">upcoming {money(r.invoice.totalCents, r.currency)}</span>
                        ) : r.invoice ? (
                          <>
                            <span className={`badge ${r.invoice.status === "paid" ? "ok" : "warn"}`}>{r.invoice.status}</span>{" "}
                            {r.hostedInvoiceUrl && <a href={r.hostedInvoiceUrl} target="_blank" rel="noreferrer">View</a>}
                          </>
                        ) : <span className="muted">—</span>}
                      </td>
                      <td><Link to={`/contracts/${r.contractId}/${month}`}>Review</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {rows.length > 0 && <CloseMonth month={month} />}
        </>
      )}
    </>
  );
}

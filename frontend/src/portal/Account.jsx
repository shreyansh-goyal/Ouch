import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { papi, usd, gbFmt, getPortalToken } from "./papi.js";

const fmtDate = (s) => new Date(typeof s === "number" ? s * 1000 : s).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export default function Account() {
  const [me, setMe] = useState(null);
  const [error, setError] = useState("");
  const [racks, setRacks] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!getPortalToken()) return;
    let stop = false;
    const load = () => papi("GET", "/me").then((d) => !stop && setMe(d)).catch((e) => setError(e.message));
    load();
    const t = setInterval(load, 4000);
    return () => { stop = true; clearInterval(t); };
  }, []);

  if (!getPortalToken()) return <Navigate to="/portal/login" replace />;
  if (!me) return <div className="pmain muted">{error || "Loading your account…"}</div>;
  if (!me.customer || me.customer.status !== "active") {
    return (
      <div className="pmain" style={{ maxWidth: 640 }}>
        <h1>Hi {me.user.name}</h1>
        <div className="price-card">
          <h3>You don't have any racks yet</h3>
          <p className="muted">Choose how many racks {me.user.company} needs and pay securely with Stripe.</p>
          <Link to="/portal/order"><button className="big">Choose racks</button></Link>
        </div>
      </div>
    );
  }

  const { customer, usage, sla, upcoming, invoices = [], server } = me;
  const tier1 = usage.tiers[0];
  const scale = Math.max(usage.gb * 1.25, (tier1.upTo || 1000) * 1.5);
  const wantRacks = racks ?? customer.racks;

  async function saveRacks() {
    setSaving(true);
    try {
      await papi("POST", "/racks", { racks: wantRacks });
      setRacks(null);
      setMe(await papi("GET", "/me"));
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="pmain">
      <div className="page-head">
        <div>
          <h1 style={{ marginBottom: 0 }}>{customer.name}</h1>
          <span className="muted">Account {customer.ref} · {me.user.email}</span>
        </div>
        <span className="badge ok">Active</span>
      </div>
      {error && <p className="error">{error}</p>}
      {me.stripeError && <div className="warnbox">Billing details are temporarily unavailable: {me.stripeError}</div>}

      <div className="stats">
        <div className="card stat">
          <span className="muted">Your servers</span>
          <b><span className={`status-dot ${server.down ? "down" : ""}`} />{server.down ? "Down" : "Operational"}</b>
          <span className="muted">{server.down ? `Since ${new Date(server.since).toLocaleTimeString()}. We're on it.` : "All racks reachable"}</span>
        </div>
        <div className="card stat">
          <span className="muted">Racks</span>
          <div className="row" style={{ margin: 0 }}>
            <div className="stepper">
              <button onClick={() => setRacks(Math.max(1, wantRacks - 1))}>−</button>
              <span>{wantRacks}</span>
              <button onClick={() => setRacks(Math.min(20, wantRacks + 1))}>+</button>
            </div>
            {wantRacks !== customer.racks && <button onClick={saveRacks} disabled={saving}>{saving ? "…" : "Update"}</button>}
          </div>
          <span className="muted">{usd(customer.racks * 100000)} a month · changes are prorated</span>
        </div>
        <div className="card stat">
          <span className="muted">Next bill</span>
          <b>{upcoming ? usd(upcoming.totalCents) : "–"}</b>
          <span className="muted">{upcoming?.date ? `Charged ${fmtDate(upcoming.date)}` : ""}</span>
        </div>
      </div>

      <div className="card">
        <div className="row between">
          <h3 style={{ margin: 0 }}>Bandwidth this month</h3>
          <span className="muted">{usage.lastAt ? `Updated ${new Date(usage.lastAt).toLocaleTimeString()}` : "No traffic yet"}</span>
        </div>
        <div className="row between" style={{ alignItems: "baseline" }}>
          <span className="big-num">{gbFmt(usage.gb)}</span>
          <span className="big-num" style={{ fontSize: "1.5rem" }}>{usd(usage.cents)}</span>
        </div>
        <div className="meter">
          <div style={{ width: `${Math.min(100, (usage.gb / scale) * 100)}%` }} />
          <span className="mark" style={{ left: `${(tier1.upTo / scale) * 100}%` }} title={`${tier1.upTo} GB: price drops to ${usage.tiers[1].centsPerGb}¢`} />
        </div>
        <div className="row between muted" style={{ fontSize: ".85rem" }}>
          <span>{gbFmt(usage.tiers[0].gb)} @ {usage.tiers[0].centsPerGb}¢ = {usd(usage.tiers[0].cents)}</span>
          <span>{usage.gb < tier1.upTo ? `${gbFmt(tier1.upTo - usage.gb)} until ${usage.tiers[1].centsPerGb}¢/GB` : `${gbFmt(usage.tiers[1].gb)} @ ${usage.tiers[1].centsPerGb}¢ = ${usd(usage.tiers[1].cents)}`}</span>
        </div>
      </div>

      <div className="two">
        <div className="card">
          <h3>Upcoming invoice</h3>
          {upcoming ? (
            <div className="lines">
              {upcoming.lines.map((l, i) => (
                <div className="tierline" key={i}>
                  <span>{l.description}<br /><small className="muted">{fmtDate(l.period.start)} – {fmtDate(l.period.end)}</small></span>
                  <b className={l.amountCents < 0 ? "ok" : ""}>{usd(l.amountCents)}</b>
                </div>
              ))}
              <div className="total"><span>Total</span><span>{usd(upcoming.totalCents)}</span></div>
            </div>
          ) : <p className="muted">Not available yet.</p>}
        </div>

        <div className="card">
          <h3>Uptime &amp; SLA</h3>
          {sla ? (
            <>
              <div className="row between" style={{ alignItems: "baseline" }}>
                <span className={`big-num ${sla.uptimePercent < sla.promisedUptime ? "bad" : ""}`}>{sla.uptimePercent}%</span>
                <span className="muted">promised {sla.promisedUptime}%</span>
              </div>
              <p className="muted" style={{ marginTop: 0 }}>{sla.downtimeMinutes} min of downtime this month.</p>
              {sla.tiers.map((t) => (
                <div className="tierline" key={t.maxUptime}>
                  <span>Below {t.maxUptime}%</span>
                  <b className={sla.discountPercent === t.discountPercent && sla.creditCents > 0 ? "ok" : "muted"}>{t.discountPercent}% off rack fees</b>
                </div>
              ))}
              <div className={sla.creditCents > 0 ? "warnbox" : ""} style={{ marginTop: ".8rem" }}>
                {sla.creditCents > 0
                  ? <>You're owed <b>{usd(sla.creditCents)}</b> this month. {sla.approvals.length ? `Approved: ${sla.approvals.map((a) => `${usd(a.amountCents)} (${a.state})`).join(", ")}.` : "Nimbus finance will confirm it; it then comes off your next invoice."}</>
                  : <span className="muted">No credit owed: we kept our promise this month.</span>}
              </div>
            </>
          ) : <p className="muted">Your SLA appears once your first payment is confirmed.</p>}
        </div>
      </div>

      <div className="card table-wrap">
        <table>
          <thead><tr><th>Invoice</th><th>Date</th><th>Status</th><th className="num">Total</th><th></th></tr></thead>
          <tbody>
            {invoices.length === 0 && <tr><td colSpan={5} className="muted">No invoices yet.</td></tr>}
            {invoices.map((i) => (
              <tr key={i.number || i.created}>
                <td>{i.number || "draft"}</td>
                <td>{fmtDate(i.created)}</td>
                <td><span className={`badge ${i.status === "paid" ? "ok" : "warn"}`}>{i.status}</span></td>
                <td className="num">{usd(i.totalCents)}</td>
                <td>{i.hostedInvoiceUrl && <a href={i.hostedInvoiceUrl} target="_blank" rel="noreferrer">View</a>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

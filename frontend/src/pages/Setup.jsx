import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.js";

export default function Setup() {
  const [customers, setCustomers] = useState([]);
  const [contracts, setContracts] = useState([]);
  const [error, setError] = useState("");

  const load = () =>
    Promise.all([api("GET", "/customers"), api("GET", "/contracts")])
      .then(([c, k]) => { setCustomers(c); setContracts(k); })
      .catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  async function removeContract(k) {
    if (!window.confirm(`Delete the contract for ${k.customerId?.name}?`)) return;
    setError("");
    try {
      await api("DELETE", `/contracts/${k._id}`);
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  const fmtTier = (t) => `${t.inclusive === false ? "<" : "≤"} ${t.maxUptime}% → ${t.discountPercent}%`;
  const rule = (k) =>
    k.ruleType === "per_hour"
      ? `${k.perHour?.percent}% per full hour${k.perHour?.maxPercent != null ? `, max ${k.perHour.maxPercent}%` : ""}`
      : k.tiers.map(fmtTier).join(" · ");
  const contractFor = (c) => contracts.find((k) => String(k.customerId?._id || k.customerId) === String(c._id));

  return (
    <>
      <div className="page-head">
        <div>
          <h2>Customers</h2>
          <p className="muted">Enterprise clients come in through the <Link to="/agent">Contract agent</Link> with their own SLA; portal clients sign up and buy racks themselves (no SLA credits).</p>
        </div>
      </div>
      {error && <p className="error">{error}</p>}

      <div className="card table-wrap">
        {customers.length === 0 ? <p className="muted" style={{ padding: "1rem" }}>No customers yet.</p> : (
          <table>
            <thead><tr><th>Customer</th><th>Type</th><th>Racks</th><th>SLA</th><th>Credit rule</th><th>Applies to</th><th>Stripe</th><th></th></tr></thead>
            <tbody>
              {customers.map((c) => {
                const k = contractFor(c);
                return (
                  <tr key={c._id}>
                    <td><b>{c.name}</b><br /><span className="muted">{c.ref} · {c.email}</span></td>
                    <td><span className={`badge ${c.kind === "portal" ? "portal" : "contract"}`}>{c.kind === "portal" ? "Portal" : "Enterprise"}</span>{c.status === "pending_payment" && <span className="badge warn" style={{ marginLeft: 6 }}>awaiting payment</span>}</td>
                    <td>{c.racks || 1}</td>
                    <td>{k ? <>{k.plan === "standard" ? "Standard" : "Custom"}{k.promisedUptime != null && <span className="muted"> · {k.promisedUptime}%</span>}</> : <span className="muted">{c.kind === "portal" ? "No SLA · uptime target only" : "no contract yet"}</span>}</td>
                    <td className="muted">{k ? rule(k) : "—"}{k?.capPercent != null && ` · cap ${k.capPercent}%`}</td>
                    <td className="muted">{k ? (k.chargesBasis === "base_and_usage" ? "base + bandwidth" : "base fee") : "—"}</td>
                    <td className="muted">{c.stripeCustomerId || "not linked"}</td>
                    <td>{k && <button className="link" onClick={() => removeContract(k)}>Delete contract</button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <p className="muted">The reference links everything: the control room's switches and meters, the contract, and the Stripe customer (metadata <code>ouch_ref</code>).</p>
    </>
  );
}

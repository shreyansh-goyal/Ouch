import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, money } from "../api.js";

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

  return (
    <>
      <h2>Setup</h2>
      {error && <p className="error">{error}</p>}

      <div className="card">
        <h3>Customers</h3>
        <p className="muted">
          Customers are added automatically when you save their contract with the <Link to="/agent">Contract agent</Link>, after they're found in Stripe.
          The reference links everything: the simulator's switch, the contract, and the Stripe customer (metadata <code>ouch_ref</code>).
        </p>
        {customers.length === 0 ? <p className="muted">No customers yet.</p> : (
        <table>
          <thead><tr><th>Name</th><th>Reference</th><th>Email</th><th>Stripe</th></tr></thead>
          <tbody>
            {customers.map((c) => (
              <tr key={c._id}>
                <td>{c.name}</td>
                <td>{c.ref || <span className="muted">none</span>}</td>
                <td className="muted">{c.email}</td>
                <td className="muted">{c.stripeCustomerId || "not linked"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        )}
      </div>

      <div className="card">
        <h3>Contracts</h3>
        <p className="muted">Add contracts with the <Link to="/agent">Contract agent</Link>. One contract per customer.</p>
        {contracts.length === 0 ? <p className="muted">No contracts yet.</p> : (
          <table>
            <thead><tr><th>Customer</th><th>Fee</th><th>Promise</th><th>Tiers</th><th>Given as</th><th></th></tr></thead>
            <tbody>
              {contracts.map((k) => (
                <tr key={k._id}>
                  <td>{k.customerId?.name} <span className="muted">{k.customerId?.ref}</span></td>
                  <td>{money(k.feeCents, k.currency)}/mo</td>
                  <td>{k.promisedUptime}%</td>
                  <td className="muted">{k.tiers.map(fmtTier).join(" · ")}</td>
                  <td>{k.outcome}</td>
                  <td><button className="link" onClick={() => removeContract(k)}>Delete</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

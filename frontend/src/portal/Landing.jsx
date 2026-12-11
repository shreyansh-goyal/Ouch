import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { papi, usd, bandwidthCents, getPortalToken } from "./papi.js";

export default function Landing() {
  const navigate = useNavigate();
  const [plans, setPlans] = useState(null);
  const [racks, setRacks] = useState(2);
  const [gb, setGb] = useState(3000);

  useEffect(() => {
    papi("GET", "/plans").then(setPlans).catch(() => {});
  }, []);

  if (!plans) return <div className="pmain muted">Loading…</div>;
  const [t1, t2] = plans.bandwidth.tiers;
  const rackCents = racks * plans.rack.unitAmountCents;
  const bwCents = bandwidthCents(gb, plans.bandwidth.tiers);
  const start = () => navigate(getPortalToken() ? "/portal/order" : "/portal/signup", { state: { racks } });

  return (
    <>
      <section className="hero">
        <span className="badge pending">Tier III facility · Pune, India</span>
        <h1 style={{ marginTop: "1rem" }}>Dedicated server racks, <span>billed by the gigabyte</span>.</h1>
        <p>Rent racks by the month and pay only for the bandwidth you use. If we miss our uptime promise, the credit lands on your next invoice automatically.</p>
        <div className="row" style={{ justifyContent: "center" }}>
          <button className="big" onClick={start}>Get your racks</button>
          <a href="#pricing" className="muted">See pricing ↓</a>
        </div>
      </section>

      <div className="pmain">
        <div className="features">
          <div className="feature"><b>Racks, not VMs</b><span className="muted">Your own dedicated hardware, cabled and powered, from {usd(plans.rack.unitAmountCents)} a rack per month.</span></div>
          <div className="feature"><b>Metered bandwidth</b><span className="muted">{t1.centsPerGb}¢ per GB for the first {t1.upTo.toLocaleString()} GB each month, then {t2.centsPerGb}¢. Billed after the month, on what you actually used.</span></div>
          <div className="feature"><b>{plans.sla.promisedUptime}% uptime, or money back</b><span className="muted">Credits are calculated from our monitoring and applied to your next invoice. No claim forms.</span></div>
        </div>

        <div id="pricing" className="two" style={{ alignItems: "start", marginTop: "2.5rem" }}>
          <div className="price-card">
            <h3>Estimate your monthly bill</h3>
            <p className="muted">Move the controls; the price is exactly what Stripe will bill.</p>
            <h4>Racks</h4>
            <div className="stepper">
              <button onClick={() => setRacks(Math.max(1, racks - 1))}>−</button>
              <span>{racks}</span>
              <button onClick={() => setRacks(Math.min(plans.maxRacks, racks + 1))}>+</button>
            </div>
            <h4>Bandwidth a month: {gb.toLocaleString()} GB</h4>
            <input type="range" min="0" max="20000" step="100" value={gb} onChange={(e) => setGb(Number(e.target.value))} style={{ width: "100%", padding: 0 }} />
            <div className="lines" style={{ marginTop: "1rem" }}>
              <div className="tierline"><span>{racks} × {plans.rack.name} @ {usd(plans.rack.unitAmountCents)}</span><b>{usd(rackCents)}</b></div>
              <div className="tierline"><span>First {Math.min(gb, t1.upTo).toLocaleString()} GB @ {t1.centsPerGb}¢</span><b>{usd(Math.min(gb, t1.upTo) * t1.centsPerGb)}</b></div>
              <div className="tierline"><span>Next {Math.max(0, gb - t1.upTo).toLocaleString()} GB @ {t2.centsPerGb}¢</span><b>{usd(Math.max(0, gb - t1.upTo) * t2.centsPerGb)}</b></div>
            </div>
            <div className="total"><span>Estimated monthly total</span><span>{usd(rackCents + bwCents)}</span></div>
            <button className="big" style={{ width: "100%", marginTop: "1.2rem" }} onClick={start}>Get {racks} rack{racks > 1 ? "s" : ""}</button>
          </div>

          <div>
            <div className="price-card" style={{ marginBottom: "1rem" }}>
              <div className="price">{usd(plans.rack.unitAmountCents)} <small>per rack / month</small></div>
              <p className="muted">Billed in advance on the 1st. Your first month is prorated from the day you sign up.</p>
              <h4>Bandwidth (billed in arrears)</h4>
              <div className="tierline"><span>First {t1.upTo.toLocaleString()} GB each month</span><b>{t1.centsPerGb}¢ / GB</b></div>
              <div className="tierline"><span>Every GB after that</span><b>{t2.centsPerGb}¢ / GB</b></div>
            </div>
            <div className="price-card">
              <h3>Standard SLA</h3>
              <p className="muted">{plans.sla.text}</p>
              {plans.sla.tiers.map((t) => (
                <div className="tierline" key={t.maxUptime}><span>Uptime below {t.maxUptime}%</span><b>{t.discountPercent}% off rack fees</b></div>
              ))}
              <p className="muted" style={{ marginBottom: 0 }}>Enterprise clients can sign a custom SLA with our sales team.</p>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

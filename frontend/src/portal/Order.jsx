import { useEffect, useState } from "react";
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { papi, usd, getPortalToken } from "./papi.js";

// Choose racks, then pay on Stripe Checkout
export default function Order() {
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const [plans, setPlans] = useState(null);
  const [me, setMe] = useState(null);
  const [racks, setRacks] = useState(location.state?.racks || 2);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!getPortalToken()) return;
    papi("GET", "/plans").then(setPlans).catch((e) => setError(e.message));
    papi("GET", "/me").then(setMe).catch((e) => setError(e.message));
  }, []);

  if (!getPortalToken()) return <Navigate to="/portal/signup" replace state={location.state} />;
  if (me?.customer?.status === "active") return <Navigate to="/portal/account" replace />;
  if (!plans || !me) return <div className="pmain muted">{error || "Loading…"}</div>;

  // First month is prorated from today to the 1st
  const now = new Date();
  const nextFirst = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const daysLeft = Math.ceil((nextFirst - now) / 86400000);
  const monthly = racks * plans.rack.unitAmountCents;
  const today = Math.round((monthly * daysLeft) / daysInMonth);

  async function pay() {
    setBusy(true);
    setError("");
    try {
      const { url } = await papi("POST", "/checkout", { racks });
      window.location.href = url; // Stripe Checkout
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <div className="pmain" style={{ maxWidth: 760 }}>
      <h1>Choose your racks</h1>
      <p className="muted">Signed in as {me.user.name}, {me.user.company}.</p>
      {params.get("cancelled") && <div className="warnbox" style={{ marginBottom: "1rem" }}>Checkout was cancelled. Nothing was charged.</div>}

      <div className="price-card">
        <div className="row between">
          <div>
            <h3 style={{ margin: 0 }}>{plans.rack.name}</h3>
            <span className="muted">{usd(plans.rack.unitAmountCents)} per rack, per month</span>
          </div>
          <div className="stepper">
            <button onClick={() => setRacks(Math.max(1, racks - 1))}>−</button>
            <span>{racks}</span>
            <button onClick={() => setRacks(Math.min(plans.maxRacks, racks + 1))}>+</button>
          </div>
        </div>

        <h4>What you'll pay</h4>
        <div className="tierline"><span>Today: racks from now to {nextFirst.toLocaleDateString(undefined, { day: "numeric", month: "short" })} ({daysLeft} of {daysInMonth} days)</span><b>{usd(today)}</b></div>
        <div className="tierline"><span>Every 1st of the month: {racks} rack{racks > 1 ? "s" : ""}, in advance</span><b>{usd(monthly)}</b></div>
        <div className="tierline"><span>Plus last month's bandwidth: first {plans.bandwidth.tiers[0].upTo.toLocaleString()} GB @ {plans.bandwidth.tiers[0].centsPerGb}¢, then {plans.bandwidth.tiers[1].centsPerGb}¢</span><b>metered</b></div>
        <div className="tierline"><span>Minus any SLA credit (uptime below {plans.sla.promisedUptime}%)</span><b className="ok">automatic</b></div>

        {error && <p className="error">{error}</p>}
        <button className="big" style={{ width: "100%", marginTop: "1.3rem" }} onClick={pay} disabled={busy}>
          {busy ? "Opening secure checkout…" : `Continue to payment · ${usd(today)} today`}
        </button>
        <p className="muted" style={{ textAlign: "center", marginBottom: 0 }}>Payment is handled by Stripe. Test mode: use card 4242 4242 4242 4242.</p>
      </div>
    </div>
  );
}

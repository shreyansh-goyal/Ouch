import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { papi } from "./papi.js";

// Back from Stripe Checkout: confirm the payment and activate the racks
export default function Welcome() {
  const [params] = useSearchParams();
  const [state, setState] = useState("checking");
  const [error, setError] = useState("");

  useEffect(() => {
    const id = params.get("session_id");
    if (!id) return setState("missing");
    let tries = 0;
    let stop = false;
    const check = async () => {
      try {
        const r = await papi("GET", `/checkout/${encodeURIComponent(id)}`);
        if (r.state === "complete") return setState("complete");
        if (++tries < 10 && !stop) setTimeout(check, 1500);
        else setState(r.state);
      } catch (e) {
        setError(e.message);
        setState("error");
      }
    };
    check();
    return () => { stop = true; };
  }, [params]);

  return (
    <div className="auth" style={{ minHeight: "calc(100vh - 70px)" }}>
      <div className="card" style={{ width: 460, textAlign: "center" }}>
        {state === "checking" && <><h2>Confirming your payment…</h2><p className="muted">This takes a few seconds.</p></>}
        {state === "complete" && (
          <>
            <div style={{ fontSize: "2.4rem" }}>🎉</div>
            <h2>Your racks are live</h2>
            <p className="muted">They're being racked and cabled in Pune. Your usage, bills and SLA are on your account page.</p>
            <Link to="/portal/account"><button className="big" style={{ width: "100%" }}>Go to my account</button></Link>
          </>
        )}
        {["open", "expired", "missing", "unknown"].includes(state) && (
          <><h2>Payment not completed</h2><p className="muted">Nothing was charged.</p><Link to="/portal/order">Back to your order</Link></>
        )}
        {state === "error" && <><h2>Something went wrong</h2><p className="error">{error}</p></>}
      </div>
    </div>
  );
}

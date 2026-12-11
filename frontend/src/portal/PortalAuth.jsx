import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { papi, setPortalToken } from "./papi.js";

export default function PortalAuth({ mode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ name: "", company: "", email: "", password: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const signup = mode === "signup";

  async function submit(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const body = signup ? form : { email: form.email, password: form.password };
      const { token } = await papi("POST", signup ? "/auth/register" : "/auth/login", body);
      setPortalToken(token);
      navigate(signup ? "/portal/order" : "/portal/account", { state: location.state });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth" style={{ minHeight: "calc(100vh - 70px)" }}>
      <form className="card" onSubmit={submit}>
        <h2>{signup ? "Create your Nimbus account" : "Welcome back"}</h2>
        <p className="muted">{signup ? "Then choose your racks and pay securely with Stripe." : "Log in to see your racks, usage and bills."}</p>
        {signup && (
          <>
            <label>Your name<input value={form.name} onChange={set("name")} required /></label>
            <label>Company<input value={form.company} onChange={set("company")} required placeholder="Appears on your invoices" /></label>
          </>
        )}
        <label>Work email<input type="email" value={form.email} onChange={set("email")} required /></label>
        <label>Password<input type="password" value={form.password} onChange={set("password")} minLength={signup ? 8 : 1} required /></label>
        {error && <p className="error">{error}</p>}
        <button disabled={busy}>{busy ? "…" : signup ? "Create account" : "Log in"}</button>
        <span className="muted">
          {signup ? <>Have an account? <Link to="/portal/login">Log in</Link></> : <>New to Nimbus? <Link to="/portal/signup">Create an account</Link></>}
        </span>
      </form>
    </div>
  );
}

import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, setToken } from "../api.js";

// Staff sign-up is off in deployed builds (the backend refuses it too) unless VITE_ALLOW_REGISTER=true
const CAN_REGISTER = import.meta.env.DEV || import.meta.env.VITE_ALLOW_REGISTER === "true";

export default function Login() {
  const navigate = useNavigate();
  const [mode, setMode] = useState("login");
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const body = mode === "login" ? { email: form.email, password: form.password } : form;
      const { token } = await api("POST", `/auth/${mode}`, body);
      setToken(token);
      navigate("/");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <form className="card" onSubmit={submit}>
        <div className="logo">O</div>
        <h2 style={{ margin: 0 }}>Ouch</h2>
        <p className="muted" style={{ marginTop: 0 }}>{mode === "login" ? "Nimbus staff console: downtime, SLA credits and invoices." : "Create your staff account."}</p>
        {mode === "register" && (
          <label>Company name<input value={form.name} onChange={set("name")} required /></label>
        )}
        <label>Email<input type="email" value={form.email} onChange={set("email")} required /></label>
        <label>Password<input type="password" value={form.password} onChange={set("password")} minLength={8} required /></label>
        {error && <p className="error">{error}</p>}
        <button disabled={busy}>{mode === "login" ? "Log in" : "Register"}</button>
        {CAN_REGISTER && (
          <button type="button" className="link" onClick={() => setMode(mode === "login" ? "register" : "login")}>
            {mode === "login" ? "No account? Register" : "Have an account? Log in"}
          </button>
        )}
      </form>
    </div>
  );
}

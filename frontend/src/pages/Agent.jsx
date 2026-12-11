import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, money } from "../api.js";

const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const KIND_LABEL = { missing: "Missing", ambiguous: "Unclear", mismatch: "Doesn't match Stripe", unsupported: "Can't run in Ouch", low_confidence: "Low confidence" };

// The agent's output -> the editable form
function toForm(r) {
  return {
    customerReference: r.customerReference || "",
    customerName: r.customerName || "",
    billingEmail: r.billingEmail || "",
    fee: r.monthlyFee ?? "",
    usageRate: r.usageRate ?? "",
    currency: (r.currency || "usd").toLowerCase(),
    ruleType: ["tiered_percent", "per_hour"].includes(r.ruleType) ? r.ruleType : "",
    promisedUptime: r.promisedUptime ?? "",
    tiers: (r.tiers || []).map((t) => ({ maxUptime: t.threshold, inclusive: t.inclusive, discountPercent: t.discountPercent })),
    perHour: { percent: r.perHour?.percent ?? "", maxPercent: r.perHour?.maxPercent ?? "" },
    chargesBasis: r.chargesBasis || "unclear",
    capPercent: r.capPercent ?? "",
    windows: r.maintenanceWindows || [],
    minOutageMinutes: r.minOutageMinutes ?? "",
    outcome: r.outcome === "refund" ? "refund" : "credit",
    billingTiming: r.billingTiming || "unspecified",
  };
}

// The form back in the agent's shape, for a fresh Stripe check and question cards
const toRules = (agent, f) => ({
  ...agent,
  customerReference: f.customerReference || null,
  monthlyFee: Number(f.fee) || null,
  currency: f.currency,
  ruleType: f.ruleType || agent.ruleType,
  chargesBasis: f.chargesBasis,
});

const num = (v) => (v === "" || v == null ? null : Number(v));

export default function Agent() {
  const navigate = useNavigate();
  const [samples, setSamples] = useState([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [agent, setAgent] = useState(null); // the agent's raw output
  const [form, setForm] = useState(null); // editable rules
  const [cards, setCards] = useState([]);
  const [answers, setAnswers] = useState({}); // card id -> chosen value
  const [stripe, setStripe] = useState(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    api("GET", "/contracts/samples").then(setSamples).catch(() => {});
  }, []);

  async function analyze() {
    setBusy(true);
    setError("");
    setAgent(null);
    setCards([]);
    setAnswers({});
    setStripe(null);
    try {
      const r = await api("POST", "/contracts/extract", { text });
      setAgent(r.rules);
      setForm(toForm(r.rules));
      setStripe(r.stripe);
      setCards(r.cards);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  // After an answer that changes who the client is or what they're billed: check Stripe and rebuild the cards.
  // Cards already answered stay on screen (answered) even if the new check no longer raises them.
  async function refresh(nextForm, nextAnswers) {
    setChecking(true);
    try {
      const r = await api("POST", "/contracts/review", { rules: toRules(agent, nextForm) });
      setStripe(r.stripe);
      setCards((old) => {
        const fresh = r.cards.filter((c) => !old.some((o) => o.id === c.id && nextAnswers[o.id] !== undefined));
        const kept = old.filter((o) => nextAnswers[o.id] !== undefined);
        return [...kept, ...fresh];
      });
    } catch (e) {
      setError(e.message);
    } finally {
      setChecking(false);
    }
  }

  function answer(card, value) {
    const nextAnswers = { ...answers, [card.id]: value };
    setAnswers(nextAnswers);
    let next = form;
    // "Use the agent's reading", "Keep as a note" and "I checked it" confirm the rules as they are:
    // only answers that carry a real value change the rule set
    if (["agent", "note", "checked"].includes(value)) {
      setForm(next);
      return;
    }
    if (card.field === "customerReference") next = { ...form, customerReference: value };
    if (card.field === "chargesBasis") next = { ...form, chargesBasis: value };
    if (card.field === "monthlyFee") next = { ...form, fee: value };
    if (card.field === "ruleType") next = { ...form, ruleType: value };
    setForm(next);
    if (["customerReference", "monthlyFee"].includes(card.field)) refresh(next, nextAnswers);
  }

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const setTier = (i, k, v) => setForm({ ...form, tiers: form.tiers.map((t, j) => (j === i ? { ...t, [k]: v } : t)) });
  const setWindow = (i, k, v) => setForm({ ...form, windows: form.windows.map((w, j) => (j === i ? { ...w, [k]: v } : w)) });
  const evidence = (field) => agent?.evidence?.find((e) => e.field === field);
  const Clause = ({ field }) => {
    const e = evidence(field);
    if (!e) return null;
    return (
      <span className={`clause ${e.confidence}`} title={e.clause}>
        {e.confidence !== "high" ? `${e.confidence} confidence` : "from contract"}
      </span>
    );
  };

  const open = cards.filter((c) => answers[c.id] === undefined);
  const notes = cards
    .filter((c) => answers[c.id] === "note" || (c.kind === "unsupported" && answers[c.id] !== undefined))
    .map((c) => c.note || c.question);
  const ruleOk =
    form &&
    (form.ruleType === "tiered_percent"
      ? form.tiers.length > 0 && form.tiers.every((t) => t.maxUptime !== "" && t.discountPercent !== "")
      : form.ruleType === "per_hour" && form.perHour.percent !== "");
  const canSave = form && open.length === 0 && stripe?.ok && form.customerReference && Number(form.fee) > 0 && ruleOk && ["base", "base_and_usage"].includes(form.chargesBasis);
  const blocker = !form
    ? ""
    : open.length
      ? `Answer ${open.length} question${open.length > 1 ? "s" : ""} first.`
      : !stripe?.ok
        ? "The client has to be found in Stripe first."
        : !["base", "base_and_usage"].includes(form.chargesBasis)
          ? "Choose which charges count."
          : !ruleOk
            ? "Fill in the credit rule."
            : "";

  async function save() {
    setError("");
    try {
      await api("POST", "/contracts", {
        customerReference: form.customerReference,
        ...(form.customerName ? { customerName: form.customerName } : {}),
        ...(form.billingEmail ? { billingEmail: form.billingEmail } : {}),
        feeCents: Math.round(Number(form.fee) * 100),
        currency: form.currency,
        promisedUptime: num(form.promisedUptime),
        ruleType: form.ruleType,
        tiers: form.ruleType === "tiered_percent"
          ? form.tiers.map((t) => ({ maxUptime: Number(t.maxUptime), inclusive: Boolean(t.inclusive), discountPercent: Number(t.discountPercent) }))
          : [],
        perHour: form.ruleType === "per_hour" ? { percent: Number(form.perHour.percent), maxPercent: num(form.perHour.maxPercent) } : null,
        chargesBasis: form.chargesBasis,
        capPercent: num(form.capPercent),
        exclusions: { windows: form.windows, minOutageMinutes: Number(form.minOutageMinutes) || 0 },
        outcome: form.outcome,
        billingTiming: form.billingTiming,
        sourceText: text,
        notes,
      });
      navigate("/");
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <>
      <h2>Contract agent</h2>
      <p className="muted">
        Paste a client contract. The agent turns it into a rule set and asks whenever the contract is unclear or disagrees with
        Stripe. Nothing is saved until every question is answered.
      </p>

      <div className="card">
        <div className="row">
          <label className="inline">
            Load sample contract{" "}
            <select value="" onChange={(e) => setText(samples.find((s) => s.id === e.target.value)?.text || "")}>
              <option value="">Choose…</option>
              {samples.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
            </select>
          </label>
        </div>
        <textarea rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder="…or paste the contract text here" />
        <div className="row">
          <button onClick={analyze} disabled={busy || text.trim().length < 20}>{busy ? "Reading the contract (about 30 s)…" : "Analyze contract"}</button>
        </div>
      </div>

      {error && <p className="error">{error}</p>}

      {agent && form && (
        <>
          <div className="card">
            <h3>What the agent found</h3>
            <p>{agent.summary}</p>
          </div>

          {cards.length > 0 && (
            <div className={`card ${open.length ? "warnbox" : "okbox"}`}>
              <h3>Questions {open.length ? `(${open.length} open)` : "(all answered)"}</h3>
              {cards.map((c) => (
                <div key={c.id} className={`qcard ${answers[c.id] !== undefined ? "answered" : ""}`}>
                  <div className="row between">
                    <b>{c.question}</b>
                    <span className="badge warn">{KIND_LABEL[c.kind] || c.kind}</span>
                  </div>
                  {c.clause && <blockquote className="muted">{c.clause}</blockquote>}
                  {c.agentReading && c.kind === "ambiguous" && c.field === "chargesBasis" && (
                    <p className="muted">Agent's reading: {c.agentReading}</p>
                  )}
                  <div className="options">
                    {c.options.length === 0 && <span className="muted">No matching client in Stripe. Create the customer in Stripe with metadata ouch_ref, then analyze again.</span>}
                    {c.options.map((o) => (
                      <button
                        key={String(o.value)}
                        className={`option ${answers[c.id] === o.value ? "chosen" : ""}`}
                        onClick={() => answer(c, o.value)}
                      >
                        <span>{o.label}{o.value === c.recommended && <span className="muted"> · best guess</span>}</span>
                        {o.detail && <small>{o.detail}</small>}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="card">
            <h3>Stripe check</h3>
            {checking ? <p className="muted">Checking Stripe…</p> : stripe?.ok ? (
              <div className="okbox">
                <b>✓ Found in Stripe:</b> {stripe.customer.name || stripe.customer.id}
                {stripe.customer.email ? ` (${stripe.customer.email})` : ""} · <code>{stripe.customer.id}</code>
                <ul>
                  {stripe.billing.subscriptions.map((s) => (
                    <li key={s.id}>Subscription {s.id} · {s.status} · {money(s.amountCents, s.currency)} a month + metered bandwidth</li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="error"><b>Can't save yet:</b> {stripe?.problem || "Stripe hasn't been checked."}</p>
            )}
            {stripe?.warning && <div className="warnbox">{stripe.warning}</div>}
            <button className="link" onClick={() => refresh(form, answers)} disabled={checking}>Check Stripe again</button>
          </div>

          <div className="card">
            <h3>Rule set (edit if needed)</h3>
            <div className="grid">
              <label>Client reference <Clause field="customerReference" /><input value={form.customerReference} onChange={set("customerReference")} placeholder="answer the question above" /></label>
              <label>Client name <Clause field="customerName" /><input value={form.customerName} onChange={set("customerName")} /></label>
              <label>Billing email <Clause field="billingEmail" /><input value={form.billingEmail} onChange={set("billingEmail")} /></label>
              <label>Currency <Clause field="currency" /><input value={form.currency} onChange={set("currency")} maxLength={3} /></label>
              <label>Base fee a month <Clause field="monthlyFee" /><input type="number" min="0.01" step="0.01" value={form.fee} onChange={set("fee")} /></label>
              <label>Bandwidth per GB <Clause field="usageRate" /><input type="number" step="0.001" value={form.usageRate} onChange={set("usageRate")} /></label>
            </div>

            <h4>Credit rule</h4>
            <div className="grid">
              <label>Rule type <Clause field="ruleType" />
                <select value={form.ruleType} onChange={set("ruleType")}>
                  <option value="">Choose…</option>
                  <option value="tiered_percent">% of charges below an uptime level</option>
                  <option value="per_hour">% of charges per full hour down</option>
                </select>
              </label>
              <label>Credit applies to <Clause field="chargesBasis" />
                <select value={form.chargesBasis} onChange={set("chargesBasis")}>
                  <option value="unclear" disabled>Unclear (answer the question)</option>
                  <option value="base">Base fee only</option>
                  <option value="base_and_usage">Base fee + bandwidth</option>
                </select>
              </label>
              <label>Promised uptime % <Clause field="promisedUptime" /><input type="number" step="0.01" value={form.promisedUptime} onChange={set("promisedUptime")} placeholder="not stated" /></label>
              <label>Cap on credits % <Clause field="capPercent" /><input type="number" step="0.01" value={form.capPercent} onChange={set("capPercent")} placeholder="no cap" /></label>
            </div>

            {form.ruleType === "tiered_percent" && (
              <>
                {form.tiers.map((t, i) => (
                  <div className="row wrap" key={i}>
                    <span>If uptime is</span>
                    <select value={t.inclusive ? "le" : "lt"} onChange={(e) => setTier(i, "inclusive", e.target.value === "le")}>
                      <option value="lt">below</option>
                      <option value="le">at or below</option>
                    </select>
                    <input className="short" type="number" step="0.01" value={t.maxUptime} onChange={(e) => setTier(i, "maxUptime", e.target.value)} />
                    <span>% → credit</span>
                    <input className="short" type="number" step="0.01" value={t.discountPercent} onChange={(e) => setTier(i, "discountPercent", e.target.value)} />
                    <span>%</span>
                    <button className="link" onClick={() => setForm({ ...form, tiers: form.tiers.filter((_, j) => j !== i) })}>Remove</button>
                  </div>
                ))}
                <button className="link" onClick={() => setForm({ ...form, tiers: [...form.tiers, { maxUptime: "", inclusive: false, discountPercent: "" }] })}>+ Add tier</button>
              </>
            )}
            {form.ruleType === "per_hour" && (
              <div className="row wrap">
                <span>Credit</span>
                <input className="short" type="number" step="0.01" value={form.perHour.percent} onChange={(e) => setForm({ ...form, perHour: { ...form.perHour, percent: e.target.value } })} />
                <span>% for each full hour down, at most</span>
                <input className="short" type="number" step="0.01" value={form.perHour.maxPercent} onChange={(e) => setForm({ ...form, perHour: { ...form.perHour, maxPercent: e.target.value } })} placeholder="—" />
                <span>%</span> <Clause field="perHour" />
              </div>
            )}

            <h4>Exclusions</h4>
            {form.windows.map((w, i) => (
              <div className="row wrap" key={i}>
                <span>Maintenance every</span>
                <select value={w.day} onChange={(e) => setWindow(i, "day", e.target.value)}>
                  {DAYS.map((d) => <option key={d} value={d}>{d}</option>)}
                </select>
                <input className="short" value={w.start} onChange={(e) => setWindow(i, "start", e.target.value)} />
                <span>to</span>
                <input className="short" value={w.end} onChange={(e) => setWindow(i, "end", e.target.value)} />
                <input className="short" value={w.timeZone} onChange={(e) => setWindow(i, "timeZone", e.target.value)} />
                <button className="link" onClick={() => setForm({ ...form, windows: form.windows.filter((_, j) => j !== i) })}>Remove</button>
                <Clause field="maintenanceWindows" />
              </div>
            ))}
            <button className="link" onClick={() => setForm({ ...form, windows: [...form.windows, { day: "sunday", start: "02:00", end: "04:00", timeZone: "UTC" }] })}>+ Add maintenance window</button>
            <div className="row wrap">
              <span>Outages shorter than</span>
              <input className="short" type="number" min="0" value={form.minOutageMinutes} onChange={set("minOutageMinutes")} placeholder="0" />
              <span>minutes don't count</span> <Clause field="minOutageMinutes" />
            </div>

            {notes.length > 0 && (
              <>
                <h4>Notes (handled outside Ouch)</h4>
                <ul>{notes.map((n, i) => <li key={i} className="muted">{n}</li>)}</ul>
              </>
            )}

            <div className="row">
              <button onClick={save} disabled={!canSave}>Save contract</button>
              <span className="muted">{canSave ? `Saves for ${form.customerName || form.customerReference} (${form.customerReference}).` : blocker}</span>
            </div>
          </div>
        </>
      )}
    </>
  );
}

// Nimbus Datacenter simulator: the datacenter's control room.
// It plays two parts of Nimbus's infrastructure, and reports both to Ouch:
//   monitoring: flip a server down/up -> POST {OUCH_URL}/api/events      { eventId, ref, status }
//               every N seconds        -> POST {OUCH_URL}/api/events/sync { states: [...] } (fixes missed events)
//   metering:   each server's traffic  -> POST {OUCH_URL}/api/events/usage { reports: [{ ref, gb }] } every 5 s
//               (Ouch sends it to Stripe's bandwidth meter, which bills it)
// The server list comes from Ouch: every active customer, enterprise contract or portal.
require("dotenv").config({ quiet: true });
const crypto = require("crypto");
const path = require("path");
const express = require("express");

const PORT = Number(process.env.PORT) || 5200;
const OUCH_URL = (process.env.OUCH_URL || "http://localhost:5000").replace(/\/$/, "");
const KEY = process.env.SIMULATOR_KEY;
const SYNC_MS = (Number(process.env.SYNC_EVERY_SEC) || 30) * 1000;
const USAGE_MS = 5000;
const MAX_RATE = 1000; // GB per minute on the dial (demo speed)
// When deployed: listen on all interfaces, and ask for this password (browser login, any username)
const DEPLOYED = Boolean(process.env.RAILWAY_ENVIRONMENT_ID);
const HOST = process.env.HOST || (DEPLOYED ? "::" : "127.0.0.1");
const PASSWORD = process.env.CONTROL_ROOM_PASSWORD || "";
if (DEPLOYED && !PASSWORD) {
  console.error("Set CONTROL_ROOM_PASSWORD: a deployed control room can take servers down and create billable traffic");
  process.exit(1);
}
if (!KEY) {
  console.error("Set SIMULATOR_KEY in .env (the same value as in Ouch's backend .env)");
  process.exit(1);
}

const servers = new Map(); // ref -> server
const log = []; // latest happenings, newest first
let ouch = { ok: null, at: null, error: null };
// Outage speed: 1 real minute of downtime counts as `speed` minutes in Ouch (so a short demo outage can break an SLA)
let speed = null; // what this room asked for (null = leave Ouch's default)
let ouchSpeed = null; // what Ouch is using

async function setSpeed(timeScale) {
  const out = await callOuch("POST", "/api/events/speed", { timeScale });
  ouchSpeed = out.timeScale;
}

function note(ref, text, ok = true) {
  log.unshift({ at: new Date(), ref, text, ok });
  log.length = Math.min(log.length, 60);
}

async function callOuch(method, pathname, body) {
  const res = await fetch(OUCH_URL + pathname, {
    method,
    headers: { "Content-Type": "application/json", "x-simulator-key": KEY },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || data.result || `HTTP ${res.status}`);
  return data;
}

// The customers to simulate, from Ouch. New ones start in the state Ouch has for them.
async function refreshServers() {
  try {
    const list = await callOuch("GET", "/api/events/servers");
    const seen = new Set();
    for (const s of list) {
      seen.add(s.ref);
      const known = servers.get(s.ref);
      const downtime = { downSince: s.downSince, downtimeMinutes: s.downtimeMinutes, uptimePercent: s.uptimePercent, incidents: s.incidents, timeScale: s.timeScale };
      if (known) Object.assign(known, { name: s.name, kind: s.kind, racks: s.racks, monthGb: Math.max(known.monthGb, s.monthGb), ...downtime });
      else {
        servers.set(s.ref, { ...s, since: new Date(), rate: 0, pending: 0, sentGb: 0, delivery: null, usage: null });
        note(s.ref, `${s.name} joined the floor (${s.kind === "portal" ? "portal client" : "contract client"}, ${s.racks} rack${s.racks > 1 ? "s" : ""})`);
      }
    }
    for (const ref of servers.keys()) if (!seen.has(ref)) servers.delete(ref); // e.g. after Reset demo
    if (list.length) ouchSpeed = list[0].timeScale;
    if (speed && ouchSpeed !== speed) await setSpeed(speed); // Ouch restarted: put our speed back
    ouch = { ok: true, at: new Date(), error: null };
  } catch (err) {
    ouch = { ok: false, at: new Date(), error: err.message };
  }
}

// Monitoring: one up/down event, retried; the same eventId is reused so Ouch counts it once
async function sendEvent(server) {
  const event = { eventId: crypto.randomUUID(), ref: server.ref, status: server.down ? "down" : "up" };
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const out = await callOuch("POST", "/api/events", event);
      server.delivery = { ok: true, at: new Date(), status: event.status, result: out.result };
      note(server.ref, `${server.name} is ${server.down ? "DOWN" : "back UP"} (Ouch: ${out.result})`, !server.down);
      return;
    } catch (err) {
      server.delivery = { ok: false, at: new Date(), status: event.status, error: err.message };
      if (attempt < 3) await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
  note(server.ref, `Couldn't tell Ouch ${server.name} is ${event.status}: ${server.delivery.error} (the next sync will fix it)`, false);
}

async function syncStates() {
  if (!servers.size) return;
  try {
    await callOuch("POST", "/api/events/sync", { states: [...servers.values()].map((s) => ({ ref: s.ref, status: s.down ? "down" : "up" })) });
  } catch (err) {
    ouch = { ok: false, at: new Date(), error: err.message };
  }
}

// Metering: traffic flows only while a server is up; whole GB are reported every 5 seconds
async function reportUsage() {
  const reports = [];
  for (const s of servers.values()) {
    if (s.down || s.rate <= 0) continue;
    s.pending += (s.rate * USAGE_MS) / 60000;
    const gb = Math.floor(s.pending);
    if (gb > 0) reports.push({ ref: s.ref, gb });
  }
  if (!reports.length) return;
  try {
    const { results } = await callOuch("POST", "/api/events/usage", { reports });
    for (const r of results) {
      const s = servers.get(r.ref);
      if (!s) continue;
      const sent = reports.find((x) => x.ref === r.ref).gb;
      if (r.ok) {
        s.pending -= sent;
        s.sentGb += sent;
        s.monthGb = r.monthGb;
        s.usage = { ok: true, at: new Date() };
      } else {
        s.usage = { ok: false, at: new Date(), error: r.error };
        note(s.ref, `Usage for ${s.name} not billed: ${r.error}`, false);
      }
    }
  } catch (err) {
    ouch = { ok: false, at: new Date(), error: err.message };
  }
}

const app = express();
app.set("trust proxy", 1);
app.get("/healthz", (req, res) => res.json({ ok: true }));
if (PASSWORD) {
  const want = crypto.createHash("sha256").update(PASSWORD).digest();
  app.use((req, res, next) => {
    const [scheme, encoded] = (req.headers.authorization || "").split(" ");
    const given = scheme === "Basic" && encoded ? Buffer.from(encoded, "base64").toString().split(":").slice(1).join(":") : "";
    if (crypto.timingSafeEqual(crypto.createHash("sha256").update(given).digest(), want)) return next();
    res.set("WWW-Authenticate", 'Basic realm="Nimbus control room", charset="UTF-8"').status(401).send("Password required");
  });
}
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/state", (req, res) =>
  res.json({ ouchUrl: OUCH_URL, ouch, speed: ouchSpeed, maxRate: MAX_RATE, servers: [...servers.values()], log: log.slice(0, 30) })
);

// Change a server: { down?: boolean, rate?: GB per minute }
app.post("/api/servers/:ref", async (req, res) => {
  const server = servers.get(req.params.ref);
  if (!server) return res.status(404).json({ error: "Unknown server" });
  const { down, rate } = req.body || {};
  if (down !== undefined && typeof down !== "boolean") return res.status(400).json({ error: "down must be true or false" });
  if (rate !== undefined && !(Number.isFinite(rate) && rate >= 0 && rate <= MAX_RATE)) return res.status(400).json({ error: `rate must be 0-${MAX_RATE}` });
  if (rate !== undefined && rate !== server.rate) {
    server.rate = rate;
    note(server.ref, `${server.name} traffic set to ${rate} GB/min`);
  }
  if (down !== undefined && server.down !== down) {
    server.down = down;
    server.since = new Date();
    await sendEvent(server);
  }
  res.json(server);
});

// Outage speed: { timeScale } (1 = real time)
app.post("/api/speed", async (req, res) => {
  const t = Number(req.body?.timeScale);
  if (!(Number.isInteger(t) && t >= 1 && t <= 1440)) return res.status(400).json({ error: "timeScale must be 1-1440" });
  try {
    await setSpeed(t);
    speed = t;
    note("ALL", t === 1 ? "Outages now count in real time" : `Outages now count ${t}× faster: 1 real minute = ${t} minutes`);
    res.json({ speed: ouchSpeed });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// Quick outage: { minutes } -> a finished outage of that length, recorded by Ouch at once (no waiting hours)
app.post("/api/servers/:ref/outage", async (req, res) => {
  const server = servers.get(req.params.ref);
  if (!server) return res.status(404).json({ error: "Unknown server" });
  const minutes = Number(req.body?.minutes);
  if (!(minutes > 0 && minutes <= 1440)) return res.status(400).json({ error: "minutes must be 1-1440" });
  try {
    await callOuch("POST", "/api/events/outage", { ref: server.ref, minutes });
    note(server.ref, `${server.name}: ${minutes}-minute outage recorded (ended a minute ago)`, false);
    await refreshServers();
    res.json({ ok: true });
  } catch (err) {
    res.status(409).json({ error: err.message });
  }
});

// This page can take servers down and generate billable traffic: local only, or password-protected when deployed
app.listen(PORT, HOST, async (err) => {
  if (err) {
    console.error(`Cannot listen on port ${PORT}: ${err.message}`);
    process.exit(1);
  }
  console.log(`Nimbus control room on ${DEPLOYED ? `port ${PORT}` : `http://localhost:${PORT}`} -> reporting to ${OUCH_URL}`);
  await refreshServers();
  setInterval(refreshServers, 3000);
  setInterval(syncStates, SYNC_MS);
  setInterval(reportUsage, USAGE_MS);
});

// backend/.env, wherever the process is started from (the host sets real variables in production)
require("dotenv").config({ path: require("node:path").join(__dirname, "..", "..", ".env"), quiet: true });

// Some networks have a local DNS that can't resolve the SRV records that
// mongodb+srv:// needs. Set DNS_SERVERS=8.8.8.8,1.1.1.1 in .env to override.
if (process.env.DNS_SERVERS) {
  require("node:dns").setServers(process.env.DNS_SERVERS.split(",").map((s) => s.trim()));
}

const missing = ["MONGO_URI", "JWT_SECRET"].filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Missing env vars: ${missing.join(", ")} (see .env.example)`);
  process.exit(1);
}

const isProd = process.env.NODE_ENV === "production";

module.exports = {
  isProd,
  // Public address of the app (Stripe Checkout returns here), e.g. https://ouch.up.railway.app
  appUrl: (process.env.APP_URL || "http://localhost:5173").replace(/\/$/, ""),
  // Admin sign-up: open in development, closed in production unless ALLOW_REGISTER=true
  allowRegister: process.env.ALLOW_REGISTER ? process.env.ALLOW_REGISTER === "true" : !isProd,
  port: Number(process.env.PORT) || 5000,
  mongoUri: process.env.MONGO_URI,
  jwtSecret: process.env.JWT_SECRET,
  corsOrigin: process.env.CORS_ORIGIN || true,
  // Shared secret the simulator sends in the x-simulator-key header
  simulatorKey: process.env.SIMULATOR_KEY || "",
  demo: {
    // 60 = one real minute of downtime counts as one hour, so a short demo outage breaks an SLA
    timeScale: Number(process.env.DEMO_TIME_SCALE) > 0 ? Number(process.env.DEMO_TIME_SCALE) : 1,
    // true = allow approving the current month before it ends (for demos)
    allowEarlyApproval: process.env.ALLOW_EARLY_APPROVAL === "true",
  },
};

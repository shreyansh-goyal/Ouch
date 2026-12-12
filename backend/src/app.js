const path = require("path");
const fs = require("fs");
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const { corsOrigin, isProd } = require("./config/env");
const { apiLimiter } = require("./middleware/rateLimit");
const { notFound, errorHandler } = require("./middleware/error");

const app = express();
// Behind Railway's proxy: use the visitor's IP (for rate limits), not the proxy's
app.set("trust proxy", 1);

app.use(helmet());
app.use(cors({ origin: corsOrigin }));
// Stripe webhooks need the raw body to check the signature, so this route comes before express.json
app.post("/api/webhooks/stripe", express.raw({ type: "application/json", limit: "1mb" }), (req, res, next) =>
  require("./controllers/webhook.controller").stripe(req, res).catch(next)
);
app.use(express.json({ limit: "100kb" }));
if (!isProd) app.use(morgan("dev"));

// Health check for the host: up, and connected to the database
app.get("/api/health", (req, res) => {
  const db = mongoose.connection.readyState === 1;
  res.status(db ? 200 : 503).json({ ok: db });
});
app.use("/api", apiLimiter, require("./routes"));

// The built frontend (admin console + client portal), served from the same address as the API
const dist = path.join(__dirname, "..", "..", "frontend", "dist");
if (fs.existsSync(path.join(dist, "index.html"))) {
  app.use(express.static(dist, { index: false, maxAge: "1h" }));
  // Any other page (e.g. /portal/account) is a React route: send the app
  app.use((req, res, next) => {
    if (req.method !== "GET" || req.path.startsWith("/api/")) return next();
    res.sendFile(path.join(dist, "index.html"));
  });
} else {
  app.get("/", (req, res) => res.send("Ouch backend is running"));
}

app.use(notFound);
app.use(errorHandler);

module.exports = app;

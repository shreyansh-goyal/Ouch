const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const { corsOrigin, isProd } = require("./config/env");
const { apiLimiter } = require("./middleware/rateLimit");
const { notFound, errorHandler } = require("./middleware/error");

const app = express();

app.use(helmet());
app.use(cors({ origin: corsOrigin }));
// Stripe webhooks need the raw body to check the signature, so this route comes before express.json
app.post("/api/webhooks/stripe", express.raw({ type: "application/json", limit: "1mb" }), (req, res, next) =>
  require("./controllers/webhook.controller").stripe(req, res).catch(next)
);
app.use(express.json({ limit: "100kb" }));
if (!isProd) app.use(morgan("dev"));

app.get("/", (req, res) => res.send("Ouch backend is running"));
app.use("/api", apiLimiter, require("./routes"));

app.use(notFound);
app.use(errorHandler);

module.exports = app;

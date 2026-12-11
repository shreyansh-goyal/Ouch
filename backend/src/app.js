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
app.use(express.json({ limit: "100kb" }));
if (!isProd) app.use(morgan("dev"));

app.get("/", (req, res) => res.send("Ouch backend is running"));
app.use("/api", apiLimiter, require("./routes"));

app.use(notFound);
app.use(errorHandler);

module.exports = app;

const crypto = require("crypto");
const { simulatorKey } = require("../config/env");
const { handleEvent, syncStates } = require("../services/incident.service");
const ApiError = require("../utils/ApiError");

// The simulator proves itself with a shared secret in the x-simulator-key header
exports.requireSimulatorKey = (req, res, next) => {
  if (!simulatorKey) return next(new ApiError(503, "Events are disabled: set SIMULATOR_KEY in the backend .env"));
  const given = Buffer.from(String(req.get("x-simulator-key") || ""));
  const expected = Buffer.from(simulatorKey);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    return next(new ApiError(401, "Invalid simulator key"));
  }
  next();
};

// POST /api/events  { eventId, ref, status: "down" | "up" }
exports.receive = async (req, res) => {
  const out = await handleEvent(req.body);
  res.status(out.result === "unknown_customer" ? 422 : 200).json(out);
};

// POST /api/events/sync  { states: [{ ref, status }] }
exports.sync = async (req, res) => {
  res.json({ results: await syncStates(req.body.states) });
};

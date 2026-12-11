const jwt = require("jsonwebtoken");
const { jwtSecret } = require("../config/env");
const ApiError = require("../utils/ApiError");

// Two kinds of login share the secret but never each other's routes:
//   admin  (Nimbus staff, the Ouch console)   -> { role: "admin", merchantId }
//   portal (Nimbus's clients, the self-serve portal) -> { role: "portal", portalUserId }
const signToken = (merchant) => jwt.sign({ role: "admin", merchantId: merchant._id.toString() }, jwtSecret, { expiresIn: "7d" });
const signPortalToken = (user) => jwt.sign({ role: "portal", portalUserId: user._id.toString() }, jwtSecret, { expiresIn: "7d" });

const verify = (req) => jwt.verify((req.headers.authorization || "").replace(/^Bearer /, ""), jwtSecret);

function requireAuth(req, res, next) {
  try {
    const p = verify(req);
    // A portal token has no merchantId: reject it instead of running unscoped queries
    if (typeof p.merchantId !== "string" || (p.role && p.role !== "admin")) throw new Error("not an admin token");
    req.merchantId = p.merchantId;
    next();
  } catch {
    next(new ApiError(401, "Unauthorized"));
  }
}

function requirePortal(req, res, next) {
  try {
    const p = verify(req);
    if (p.role !== "portal" || typeof p.portalUserId !== "string") throw new Error("not a portal token");
    req.portalUserId = p.portalUserId;
    next();
  } catch {
    next(new ApiError(401, "Please log in"));
  }
}

module.exports = { requireAuth, requirePortal, signToken, signPortalToken };

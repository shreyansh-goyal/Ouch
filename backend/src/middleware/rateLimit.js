const { rateLimit } = require("express-rate-limit");

const json = (error) => ({ error });

// Brute-force protection for login / register
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: json("Too many attempts, try again later"),
});

// General API limit
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: json("Too many requests"),
});

module.exports = { authLimiter, apiLimiter };

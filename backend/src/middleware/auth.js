const jwt = require("jsonwebtoken");
const { jwtSecret } = require("../config/env");
const ApiError = require("../utils/ApiError");

const signToken = (merchant) => jwt.sign({ merchantId: merchant._id.toString() }, jwtSecret, { expiresIn: "7d" });

function requireAuth(req, res, next) {
  const token = (req.headers.authorization || "").replace(/^Bearer /, "");
  try {
    req.merchantId = jwt.verify(token, jwtSecret).merchantId;
    next();
  } catch {
    next(new ApiError(401, "Unauthorized"));
  }
}

module.exports = { requireAuth, signToken };

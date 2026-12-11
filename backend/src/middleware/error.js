const ApiError = require("../utils/ApiError");

const notFound = (req, res, next) => next(new ApiError(404, "Route not found"));

// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, next) => {
  if (err instanceof ApiError) return res.status(err.status).json({ error: err.message });
  if (err.type === "entity.parse.failed") return res.status(400).json({ error: "Invalid JSON" });
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
};

module.exports = { notFound, errorHandler };

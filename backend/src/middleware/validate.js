const mongoose = require("mongoose");
const ApiError = require("../utils/ApiError");

// validate(zodSchema) checks req.body and replaces it with the cleaned values
const validate = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.body ?? {});
  if (!result.success) {
    const message = result.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
    return next(new ApiError(400, message));
  }
  req.body = result.data;
  next();
};

// router.param("id", validObjectId) rejects malformed ids with a 404
const validObjectId = (req, res, next, id) =>
  mongoose.isValidObjectId(id) ? next() : next(new ApiError(404, "Not found"));

module.exports = { validate, validObjectId };

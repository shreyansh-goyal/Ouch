const router = require("express").Router();
const { rateLimit } = require("express-rate-limit");
const { validate, validObjectId } = require("../middleware/validate");
const schemas = require("../validators");
const ctrl = require("../controllers/contract.controller");

// Each extraction is a paid model call, so keep it modest per client
const agentLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many contract analyses this hour, try again later" },
});

router.param("id", validObjectId);

router.get("/", ctrl.list);
router.get("/samples", ctrl.samples);
router.post("/", validate(schemas.contract), ctrl.create);
router.delete("/:id", ctrl.remove);
// Contract agent: read contract text, propose rules. Nothing is saved here.
router.post("/extract", agentLimiter, validate(schemas.contractText), ctrl.extract);
// Stripe check + question cards again after the person answered some cards
router.post("/review", validate(schemas.contractReview), ctrl.review);
// Re-check the customer in Stripe (read-only), e.g. after creating them there
router.post("/check-stripe", validate(schemas.stripeCheck), ctrl.checkStripe);

module.exports = router;

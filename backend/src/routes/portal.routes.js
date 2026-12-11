const router = require("express").Router();
const { validate } = require("../middleware/validate");
const { requirePortal } = require("../middleware/auth");
const { authLimiter } = require("../middleware/rateLimit");
const schemas = require("../validators");
const ctrl = require("../controllers/portal.controller");

// The client portal (its own logins, separate from the Ouch admin console)
router.get("/plans", ctrl.plans);
router.post("/auth/register", authLimiter, validate(schemas.portalRegister), ctrl.register);
router.post("/auth/login", authLimiter, validate(schemas.login), ctrl.login);

router.use(requirePortal);
router.get("/me", ctrl.me);
router.post("/checkout", validate(schemas.rackCount), ctrl.checkout);
router.get("/checkout/:sessionId", ctrl.confirm);
router.post("/racks", validate(schemas.rackCount), ctrl.racks);

module.exports = router;

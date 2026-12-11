const router = require("express").Router();
const { requireAuth } = require("../middleware/auth");
const { authLimiter } = require("../middleware/rateLimit");

// Public
router.use("/auth", authLimiter, require("./auth.routes"));
// Simulator events (protected by the simulator key, not a login)
router.use("/events", require("./event.routes"));
// Client portal (portal logins only)
router.use("/portal", require("./portal.routes"));

// Everything below needs a valid token and is scoped to that merchant
router.use(requireAuth);
router.use("/customers", require("./customer.routes"));
router.get("/incidents", require("../controllers/incident.controller").list);
router.post(
  "/incidents/preset",
  require("../middleware/validate").validate(require("../validators").presetOutage),
  require("../controllers/incident.controller").preset
);
const demoCtl = require("../controllers/demo.controller");
router.get("/demo/reset", demoCtl.status);
router.post("/demo/reset", demoCtl.reset);
router.use("/contracts", require("./contract.routes"));
const month = require("../controllers/month.controller");
router.get("/month/close", month.status);
router.post("/month/close", month.close);
router.use("/", require("./credit.routes"));

module.exports = router;

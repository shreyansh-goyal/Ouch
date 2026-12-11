const router = require("express").Router();
const { validate } = require("../middleware/validate");
const schemas = require("../validators");
const ctrl = require("../controllers/event.controller");

// Called by the simulator (not by logged-in users)
router.use(ctrl.requireSimulatorKey);
router.post("/", validate(schemas.event), ctrl.receive);
router.post("/sync", validate(schemas.sync), ctrl.sync);

module.exports = router;

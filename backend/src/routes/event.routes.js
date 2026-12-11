const router = require("express").Router();
const { validate } = require("../middleware/validate");
const schemas = require("../validators");
const ctrl = require("../controllers/event.controller");

// Called by the simulator (not by logged-in users)
router.use(ctrl.requireSimulatorKey);
router.post("/", validate(schemas.event), ctrl.receive);
router.post("/sync", validate(schemas.sync), ctrl.sync);
// The servers to simulate (every customer with a reference) and their bandwidth reports
router.get("/servers", ctrl.servers);
router.post("/usage", validate(schemas.usage), ctrl.usage);
router.post("/outage", validate(schemas.outage), ctrl.outage);
router.post("/speed", validate(schemas.speed), ctrl.speed);

module.exports = router;

const router = require("express").Router();
const { validate } = require("../middleware/validate");
const schemas = require("../validators");
const ctrl = require("../controllers/customer.controller");

router.get("/", ctrl.list);
router.post("/", validate(schemas.customer), ctrl.create);

module.exports = router;

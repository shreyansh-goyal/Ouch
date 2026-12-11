const router = require("express").Router();
const { validObjectId } = require("../middleware/validate");
const ctrl = require("../controllers/credit.controller");

router.param("id", validObjectId);

router.get("/credits", ctrl.listForMonth);
router.get("/contracts/:id/credits/:month", ctrl.getOne);
router.post("/contracts/:id/credits/:month/approve", ctrl.approve);

module.exports = router;

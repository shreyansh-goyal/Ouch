const router = require("express").Router();
const { validate } = require("../middleware/validate");
const schemas = require("../validators");
const auth = require("../controllers/auth.controller");

router.post("/register", validate(schemas.register), auth.register);
router.post("/login", validate(schemas.login), auth.login);

module.exports = router;

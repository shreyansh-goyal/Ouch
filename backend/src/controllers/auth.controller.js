const bcrypt = require("bcryptjs");
const { Merchant } = require("../models");
const { signToken } = require("../middleware/auth");
const ApiError = require("../utils/ApiError");
const { allowRegister } = require("../config/env");

const publicMerchant = (m) => ({ id: m._id, name: m.name, email: m.email });

exports.register = async (req, res) => {
  if (!allowRegister) throw new ApiError(403, "Admin sign-up is closed. Ask an existing admin for access.");
  const { name, email, password } = req.body;
  if (await Merchant.exists({ email })) throw new ApiError(409, "Email already registered");
  const merchant = await Merchant.create({ name, email, passwordHash: await bcrypt.hash(password, 10) });
  res.status(201).json({ token: signToken(merchant), merchant: publicMerchant(merchant) });
};

exports.login = async (req, res) => {
  const { email, password } = req.body;
  const merchant = await Merchant.findOne({ email });
  if (!merchant || !(await bcrypt.compare(password, merchant.passwordHash)))
    throw new ApiError(401, "Invalid email or password");
  res.json({ token: signToken(merchant), merchant: publicMerchant(merchant) });
};

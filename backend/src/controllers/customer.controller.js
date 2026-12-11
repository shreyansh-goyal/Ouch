const { Customer } = require("../models");
const ApiError = require("../utils/ApiError");

exports.create = async (req, res) => {
  try {
    res.status(201).json(await Customer.create({ ...req.body, merchantId: req.merchantId }));
  } catch (err) {
    if (err.code === 11000) throw new ApiError(409, `Reference ${req.body.ref} is already used by another customer`);
    throw err;
  }
};

exports.list = async (req, res) => {
  res.json(await Customer.find({ merchantId: req.merchantId }).sort({ name: 1 }));
};

// Reset demo (judge control): reruns the seed script for the logged-in account, with the Northwind and
// Kestrel contracts saved, so the next judge starts from a clean month. Takes about a minute
// (Stripe test clocks), so it runs in the background and the page polls.
// Off in production: it deletes demo data.
const { spawn } = require("node:child_process");
const path = require("node:path");
const { Merchant } = require("../models");
const { isProd } = require("../config/env");
const stripeSvc = require("../services/stripe.service");
const ApiError = require("../utils/ApiError");

let job = { state: "idle" };

exports.status = async (req, res) => res.json(job);

exports.reset = async (req, res) => {
  if (isProd) throw new ApiError(403, "Reset demo is turned off in production");
  if (job.state === "running") throw new ApiError(409, "A reset is already running");
  const merchant = await Merchant.findById(req.merchantId, "email").lean();
  if (!merchant) throw new ApiError(404, "Account not found");

  job = { state: "running", startedAt: new Date(), log: [] };
  const child = spawn(process.execPath, [path.join(__dirname, "../../scripts/seed-demo.js"), "--email", merchant.email, "--with-contracts"], {
    cwd: path.join(__dirname, "../.."),
    env: process.env,
  });
  const collect = (buf) => {
    for (const line of String(buf).split(/\r?\n/)) if (line.trim()) job.log.push(line.replace(/(sk|rk)_(test|live)_[A-Za-z0-9]+/g, "$1_***"));
    job.log = job.log.slice(-40);
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  child.on("close", (code) => {
    stripeSvc.clearChargesCache();
    job = { ...job, state: code === 0 ? "done" : "failed", finishedAt: new Date(), code };
  });
  res.status(202).json(job);
};

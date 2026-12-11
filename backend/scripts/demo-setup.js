// Prepares the Nimbus Datacenter demo for one Ouch login: creates or updates the 3 customers
// with their references in that login's account. Contracts are NOT created here: add them on the
// Contract agent page.
//
// Usage: npm run demo:setup -- [--email you@example.com] [--clean-old] [--reset]
//   --email      the Ouch login to set up (default demo@ouch.test, created with the test password
//                password123 if missing)
//   --clean-old  DELETE the old URL-monitoring data: all monitors and checks, contracts tied to a
//                monitor, and the "Acme Corp" seed customer
//   --reset      DELETE that account's contracts, incidents and credits (Stripe is not touched)
require("../src/config/env");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const { Merchant, Customer, Contract, Incident, Credit } = require("../src/models");

const CUSTOMERS = [
  { ref: "NW-001", name: "Northwind Retail Ltd.", email: "billing@northwind-retail.test" },
  { ref: "GX-002", name: "Globex Logistics Inc.", email: "accounts@globex-logistics.test" },
  { ref: "IH-003", name: "Initech Health Systems", email: "finance@initech-health.test" },
];

async function main() {
  await mongoose.connect(process.env.MONGO_URI);
  const args = process.argv.slice(2);
  const i = args.indexOf("--email");
  const email = i >= 0 ? String(args[i + 1] || "").toLowerCase() : "demo@ouch.test";

  let merchant = await Merchant.findOne({ email });
  if (!merchant && email !== "demo@ouch.test") throw new Error(`No Ouch account with email ${email}`);
  if (!merchant) {
    merchant = await Merchant.create({
      name: "Nimbus Datacenter",
      email,
      passwordHash: await bcrypt.hash("password123", 10),
      planStatus: "active",
    });
  }
  const m = merchant._id;
  const db = mongoose.connection.db;

  if (args.includes("--clean-old")) {
    const checks = await db.collection("checks").deleteMany({});
    const mons = await db.collection("monitors").deleteMany({});
    const old = await db.collection("contracts").deleteMany({ monitorId: { $exists: true } });
    const acme = await db.collection("customers").deleteMany({ name: "Acme Corp" });
    console.log(`Old data deleted: ${mons.deletedCount} monitors, ${checks.deletedCount} checks, ${old.deletedCount} URL contracts, ${acme.deletedCount} Acme customer`);
  }

  if (args.includes("--reset")) {
    const ids = (await Contract.find({ merchantId: m }, "_id")).map((c) => c._id);
    const cr = await Credit.deleteMany({ contractId: { $in: ids } });
    const co = await Contract.deleteMany({ merchantId: m });
    const inc = await Incident.deleteMany({ merchantId: m });
    console.log(`Reset ${email}: ${co.deletedCount} contracts, ${inc.deletedCount} incidents, ${cr.deletedCount} credits deleted`);
  }

  for (const c of CUSTOMERS) {
    // Match by reference, else by exact name in this account (e.g. created earlier on the agent page)
    const existing = (await Customer.findOne({ ref: c.ref })) || (await Customer.findOne({ merchantId: m, name: c.name }));
    if (existing && String(existing.merchantId) !== String(m)) {
      console.log(`Skipped  ${c.ref}  already belongs to another account`);
    } else if (existing) {
      Object.assign(existing, c);
      await existing.save();
      console.log(`Updated  ${c.ref}  ${c.name}`);
    } else {
      await Customer.create({ ...c, merchantId: m });
      console.log(`Created  ${c.ref}  ${c.name}`);
    }
  }

  // New indexes: unique refs, one contract per customer, one open incident per customer
  for (const [name, model] of [["customers", Customer], ["contracts", Contract], ["incidents", Incident]]) {
    try {
      await model.createIndexes();
    } catch (err) {
      console.log(`Index on ${name} not created yet: ${err.message.split("\n")[0]}` + (name === "contracts" ? " (run with --clean-old to remove the old duplicate contracts)" : ""));
    }
  }
  console.log(`Done for ${email}`);
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err.message);
  await mongoose.disconnect();
  process.exit(1);
});

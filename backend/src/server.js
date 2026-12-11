const { port } = require("./config/env");
const { connectDb } = require("./config/db");
const app = require("./app");
const mongoose = require("mongoose");

async function main() {
  await connectDb();
  const server = app.listen(port, (err) => {
    // Express 5 reports listen errors (e.g. port already in use) here
    if (err) {
      console.error(`Cannot listen on port ${port}: ${err.message}`);
      process.exit(1);
    }
    console.log(`Server running on http://localhost:${port}`);
  });

  const shutdown = async () => {
    server.close();
    await mongoose.disconnect();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("Failed to start:", err.message);
  process.exit(1);
});

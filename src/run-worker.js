const { openDatabase } = require("./db");
const { createPublishingService } = require("./publishing");
const { createWorker } = require("./worker");
const { workerConfig } = require("./worker-config");

const configuration = workerConfig();
const database = openDatabase();
const publishingService = createPublishingService({ database, leaseMs: configuration.leaseMs });
const worker = createWorker({ database, publishingService, ...configuration });
worker.start();
console.log("Standalone worker running; due approved slots are read from SQLite.");
let closing = false;
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, async () => {
  if (closing) return;
  closing = true;
  await worker.stop();
  database.close();
  process.exit(0);
});

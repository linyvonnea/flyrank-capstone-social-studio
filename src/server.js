const { openDatabase } = require("./db");
const { createApp } = require("./app");
const { createPublishingService } = require("./publishing");
const { createWorker } = require("./worker");
const { workerConfig } = require("./worker-config");

const port = Number(process.env.PORT || 3001);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be an integer from 1 to 65535");

const configuration = workerConfig();
const database = openDatabase();
const publishingService = createPublishingService({ database, leaseMs: configuration.leaseMs });
const worker = createWorker({ database, publishingService, ...configuration });
const server = createApp({ database, publishingService }).listen(port, "127.0.0.1", () => {
  console.log(`Social Media Studio running at http://localhost:${port}`);
  if (configuration.enabled) {
    worker.start();
    console.log("Automatic worker enabled; approved due slots will publish.");
  }
});
server.on("error", async (error) => {
  console.error("Server could not start:", error.code);
  await worker.stop();
  database.close();
  process.exitCode = 1;
});
let closing = false;
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, async () => {
    if (closing) return;
    closing = true;
    await Promise.all([new Promise((resolve) => server.close(resolve)), worker.stop()]);
    database.close();
    process.exit(0);
  });
}

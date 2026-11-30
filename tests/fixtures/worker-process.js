// Fault injection belongs in this test-only process, never in the real adapter.
const { openDatabase } = require("../../src/db");
const { createPublisher } = require("../../src/publishers");
const { createPublishingService } = require("../../src/publishing");
const { createWorker } = require("../../src/worker");

const database = openDatabase(process.env.STUDIO_TEST_DATABASE);
const now = () => Date.now() + Number(process.env.STUDIO_TEST_CLOCK_OFFSET || 0);
let sends = 0;
const publishingService = createPublishingService({ database, now, publisherFactory(name) {
  if (!["mock_x", "mock_linkedin"].includes(name)) throw new Error("This fixture only permits mock publishers");
  const adapter = createPublisher(database, name);
  return {
    safeRetryWindowMs: adapter.safeRetryWindowMs,
    async publish(input) {
      const result = await adapter.publish(input);
      if (process.env.STUDIO_TEST_PAUSE === "true" && ++sends === 2) {
        process.send({ event: "accepted_without_receipt" });
        await new Promise(() => { setInterval(() => {}, 1000); });
      }
      return result;
    },
  };
} });
const worker = createWorker({ database, publishingService, now, pollMs: 100, onEvent: (event) => process.send(event) });
worker.start();
process.once("SIGTERM", async () => {
  await worker.stop();
  database.close();
  process.exit(0);
});

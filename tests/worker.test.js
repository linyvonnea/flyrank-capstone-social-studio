const test = require("node:test");
const assert = require("node:assert/strict");
const { openDatabase } = require("../src/db");
const { createPost, createManualVariant } = require("../src/store");
const { approveVariant } = require("../src/review");
const { scheduleVariant } = require("../src/slots");
const { createPublishingService } = require("../src/publishing");
const { MockXPublisher } = require("../src/publishers/mock");
const { PublishError } = require("../src/publishers/social-publisher");
const { createWorker } = require("../src/worker");
const { workerConfig } = require("../src/worker-config");
const { runRecoveryProof } = require("../scripts/recovery-proof");

function setup(context) {
  const database = openDatabase(":memory:");
  context.after(() => database.close());
  let time = Date.parse("2030-01-01T00:00:00Z");
  const now = () => time;
  function job(offset = 1000) {
    const post = createPost(database, { title: "Worker test", markdown: "Durable job storage." });
    const variant = createManualVariant(database, post.id, { profile: "x", text: "Quick take: Durable job storage. #Build" });
    approveVariant(database, variant.id, { revision: 1 });
    return scheduleVariant(database, variant.id, { due_at: new Date(time + offset).toISOString() }, { now, bindingFor: () => ({ publisher: "mock_x", target: "local" }) }).slot;
  }
  function worker(options = {}) {
    return createWorker({ database, now, publishingService: createPublishingService({ database, now }), onEvent: () => {}, ...options });
  }
  return { database, now, job, worker, advance: (ms) => { time += ms; } };
}
const count = (db, table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

test("worker publishes due approved jobs, leaves future jobs alone, and does not resend", async (context) => {
  const f = setup(context);
  f.job(); f.job(60000);
  assert.equal(await f.worker().runOnce(), 0);
  f.advance(2000);
  const worker = f.worker();
  await worker.runOnce(); await worker.runOnce();
  assert.equal(count(f.database, "mock_posts"), 1);
  assert.equal(count(f.database, "publish_attempts"), 1);
});

test("bounded batches resume from stored jobs without an in-memory queue", async (context) => {
  const f = setup(context);
  f.job(); f.job(); f.job(); f.advance(2000);
  await f.worker({ batchSize: 1 }).runOnce();
  assert.equal(count(f.database, "publish_receipts"), 1);
  await f.worker().runOnce();
  assert.equal(count(f.database, "publish_receipts"), 3);
});

test("a rate-limited job waits while another due job completes", async (context) => {
  const f = setup(context);
  const blocked = f.job(); f.job(); f.advance(2000);
  const publishingService = createPublishingService({ database: f.database, now: f.now, publisherFactory: () => ({ safeRetryWindowMs: Infinity, publish: async (input) => {
    if (input.idempotencyKey === blocked.idempotency_key) throw new PublishError("RATE_LIMITED", "retryable", 5000);
    return new MockXPublisher(f.database).publish(input);
  } }) });
  const worker = f.worker({ publishingService });
  await worker.runOnce(); await worker.runOnce();
  assert.equal(count(f.database, "publish_receipts"), 1);
  assert.equal(count(f.database, "publish_attempts"), 2);
  assert.equal(f.database.prepare("SELECT next_attempt_at FROM slots WHERE id = ?").get(blocked.id).next_attempt_at, new Date(f.now() + 5000).toISOString());
});

test("held uncertain jobs and active leases are not polled repeatedly", async (context) => {
  const f = setup(context);
  const held = f.job(); const claimed = f.job(); f.advance(2000);
  f.database.prepare("UPDATE slots SET state = 'needs_reconciliation', next_attempt_at = NULL WHERE id = ?").run(held.id);
  f.database.prepare("UPDATE slots SET state = 'claimed', lease_expires_at = ? WHERE id = ?").run(new Date(f.now() + 30000).toISOString(), claimed.id);
  assert.equal(await f.worker().runOnce(), 0);
  assert.equal(count(f.database, "publish_attempts"), 0);
});

test("overlapping ticks share work and graceful stop does not start the rest of a batch", async (context) => {
  const f = setup(context);
  f.job(); f.job(); f.advance(2000);
  let release;
  let accepted;
  const waiting = new Promise((resolve) => { accepted = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  const publishingService = createPublishingService({ database: f.database, now: f.now, publisherFactory: () => ({ safeRetryWindowMs: Infinity, publish: async (input) => {
    accepted(); await gate;
    return new MockXPublisher(f.database).publish(input);
  } }) });
  const worker = f.worker({ publishingService });
  const first = worker.runOnce(); const second = worker.runOnce();
  assert.equal(first, second);
  await waiting;
  const stopped = worker.stop(); release(); await stopped;
  assert.equal(count(f.database, "publish_receipts"), 1);
  assert.equal(await worker.runOnce(), 0);
});

test("invalid approved snapshots are parked without starving other jobs", async (context) => {
  const f = setup(context);
  const invalid = f.job(); f.job(); f.advance(2000);
  f.database.prepare("UPDATE variants SET status = 'draft' WHERE id = ?").run(invalid.variant_id);
  const worker = f.worker(); await worker.runOnce(); await worker.runOnce();
  assert.equal(f.database.prepare("SELECT state FROM slots WHERE id = ?").get(invalid.id).state, "failed");
  assert.equal(count(f.database, "publish_receipts"), 1);
  assert.equal(count(f.database, "publish_attempts"), 2);
});

test("worker configuration validates polling, batch, and lease limits", () => {
  assert.equal(workerConfig({}).enabled, true);
  assert.equal(workerConfig({ WORKER_ENABLED: "false" }).enabled, false);
  for (const input of [{ WORKER_POLL_MS: "1" }, { WORKER_LEASE_MS: "10" }, { WORKER_BATCH_SIZE: "0" }, { WORKER_ENABLED: "yes" }]) assert.throws(() => workerConfig(input));
});

test("SIGKILL mid-publish and process restart recover one post per slot", { timeout: 15000 }, async () => {
  const result = await runRecoveryProof({ realTime: false });
  assert.deepEqual(result, { posts: 3, receipts: 3, successes: 3, interrupted: 1, duplicates: 0 });
});

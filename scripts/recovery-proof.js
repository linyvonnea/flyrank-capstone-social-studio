const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { once } = require("node:events");
const { openDatabase } = require("../src/db");
const { createPost, createManualVariant } = require("../src/store");
const { approveVariant } = require("../src/review");
const { scheduleVariant } = require("../src/slots");
const { createPublishingService } = require("../src/publishing");

async function runRecoveryProof({ realTime = true, onLog = () => {} } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "studio-recovery-"));
  const filename = join(directory, "studio.db");
  const database = openDatabase(filename);
  const children = [];
  const total = (table) => database.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
  function launch(pause, offset = 0) {
    const child = fork(resolve(__dirname, "../tests/fixtures/worker-process.js"), [], {
      env: { ...process.env, STUDIO_TEST_DATABASE: filename, STUDIO_TEST_PAUSE: String(pause), STUDIO_TEST_CLOCK_OFFSET: String(offset) },
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    });
    child.stderr.resume();
    children.push(child);
    return child;
  }
  function waitFor(child, condition, timeout) {
    return new Promise((resolvePromise, reject) => {
      const timer = setTimeout(() => finish(new Error("Recovery checkpoint timed out")), timeout);
      const onMessage = (event) => {
        try { if (condition(event)) finish(); } catch (error) { finish(error); }
      };
      const onExit = () => finish(new Error("Test worker exited before the checkpoint"));
      function finish(error) {
        clearTimeout(timer);
        child.off("message", onMessage);
        child.off("exit", onExit);
        error ? reject(error) : resolvePromise();
      }
      child.on("message", onMessage);
      child.once("exit", onExit);
    });
  }
  try {
    const dueAt = new Date(Date.now() + 1000).toISOString();
    const slots = [];
    for (let index = 0; index < 3; index++) {
      const post = createPost(database, { title: `Recovery proof ${index + 1}`, markdown: "Durable jobs preserve their payload and idempotency key." });
      const variant = createManualVariant(database, post.id, { profile: "x", text: `Quick take: Recovery proof ${index + 1}. #Build` });
      approveVariant(database, variant.id, { revision: 1 });
      slots.push(scheduleVariant(database, variant.id, { due_at: dueAt }, { bindingFor: () => ({ publisher: index % 2 ? "mock_linkedin" : "mock_x", target: "local" }) }).slot);
    }
    const first = launch(true);
    await waitFor(first, (event) => event.event === "accepted_without_receipt", 10000);
    assert.equal(total("mock_posts"), 2);
    assert.equal(total("publish_receipts"), 1);
    const exited = once(first, "exit");
    first.kill("SIGKILL");
    const [, signal] = await exited;
    assert.equal(signal, "SIGKILL");
    onLog("PASS: killed the worker mid-batch after remote mock acceptance: 2 posts, 1 receipt.");
    const restarted = launch(false, realTime ? 0 : 31000);
    onLog(realTime ? "Restarted worker; waiting for the persisted 30-second lease to expire." : "Restarted worker with the test clock advanced past lease expiry.");
    await waitFor(restarted, () => total("publish_receipts") === 3, realTime ? 45000 : 10000);
    const stopped = once(restarted, "exit");
    restarted.kill("SIGTERM");
    await stopped;
    assert.equal(total("mock_posts"), 3);
    assert.equal(total("publish_receipts"), 3);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM publish_attempts WHERE outcome = 'success'").get().n, 3);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM publish_attempts WHERE outcome = 'interrupted'").get().n, 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM slots WHERE state = 'published'").get().n, 3);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM variants WHERE status = 'published'").get().n, 3);
    const service = createPublishingService({ database, publisherFactory: () => { throw new Error("Saved receipts must bypass the adapter"); } });
    for (const slot of slots) assert.equal((await service.publishSlot(slot.id)).created, false);
    const result = { posts: total("mock_posts"), receipts: total("publish_receipts"), successes: 3, interrupted: 1, duplicates: 0 };
    onLog("PASS: restart completed all 3 slots: 3 posts, 3 receipts, 3 successes, 1 interrupted attempt, 0 duplicates.");
    onLog("PASS: replaying every completed slot reused its receipt without an adapter call.");
    return result;
  } finally {
    for (const child of children) if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
    }
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

module.exports = { runRecoveryProof };

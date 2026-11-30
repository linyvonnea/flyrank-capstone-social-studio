const { createPublishingService } = require("./publishing");

function createWorker({ database, publishingService = createPublishingService({ database }), now = Date.now,
  pollMs = 1000, batchSize = 25, onEvent = (event) => console.log(JSON.stringify(event)) }) {
  if (!Number.isInteger(pollMs) || pollMs < 100) throw new Error("WORKER_POLL_MS must be an integer of at least 100");
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) throw new Error("WORKER_BATCH_SIZE must be an integer from 1 to 100");
  let timer;
  let running;
  let stopped = false;
  let started = false;

  async function processBatch() {
    const timestamp = new Date(now()).toISOString();
    const jobs = database.prepare(`
      SELECT id FROM slots WHERE due_at <= ?
      AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
      AND (state = 'queued'
        OR (state = 'claimed' AND (lease_expires_at IS NULL OR lease_expires_at <= ?))
        OR (state = 'needs_reconciliation' AND next_attempt_at IS NOT NULL))
      ORDER BY due_at, id LIMIT ?
    `).all(timestamp, timestamp, timestamp, batchSize);
    for (const { id } of jobs) {
      if (stopped) break;
      try {
        const result = await publishingService.publishSlot(id);
        onEvent({ event: result.created ? "published" : "receipt_reused", slot_id: id, external_id: result.receipt.external_id });
      } catch (error) {
        const code = error.details?.[0]?.code || "WORKER_PUBLISH_FAILED";
        // These snapshots cannot become valid through a normal retry. Park them
        // instead of filling history and starving other jobs on every poll.
        if (["APPROVAL_REQUIRED", "CONSTRAINT_VIOLATION"].includes(code)) {
          database.prepare("UPDATE slots SET state = 'failed', updated_at = ? WHERE id = ? AND state = 'queued'").run(new Date(now()).toISOString(), id);
        } else if (code === "PUBLISHER_UNAVAILABLE") {
          database.prepare("UPDATE slots SET next_attempt_at = ? WHERE id = ? AND state = 'queued'").run(new Date(now() + 60000).toISOString(), id);
        }
        onEvent({ event: "publish_waiting", slot_id: id, code });
      }
    }
    return jobs.length;
  }

  function runOnce() {
    if (running) return running;
    if (stopped) return Promise.resolve(0);
    running = processBatch().finally(() => { running = undefined; });
    return running;
  }

  async function cycle() {
    try { await runOnce(); }
    catch { onEvent({ event: "worker_error", code: "WORKER_CYCLE_FAILED" }); }
    if (!stopped) timer = setTimeout(cycle, pollMs);
  }

  return {
    runOnce,
    start() {
      if (started || stopped) return;
      started = true;
      void cycle();
    },
    async stop() {
      stopped = true;
      clearTimeout(timer);
      if (running) await running;
    },
  };
}

module.exports = { createWorker };

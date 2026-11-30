const { randomUUID } = require("node:crypto");
const { inTransaction } = require("./db");
const { HttpError } = require("./errors");
const { getSlot } = require("./slots");
const { getVariant } = require("./store");
const { assertValidVariant } = require("./profiles");
const { createPublisher } = require("./publishers");
const { PublishError } = require("./publishers/social-publisher");

function createPublishingService({ database, publisherFactory = (name) => createPublisher(database, name), now = Date.now, leaseMs = 30000 }) {
  if (!Number.isInteger(leaseMs) || leaseMs < 30000) throw new Error("WORKER_LEASE_MS must be an integer of at least 30000");
  const iso = () => new Date(now()).toISOString();
  const receiptFor = (key) => database.prepare("SELECT * FROM publish_receipts WHERE idempotency_key = ?").get(key);

  function attempt(slotId, outcome, code = null, receipt) {
    const id = randomUUID();
    const number = database.prepare("SELECT COALESCE(MAX(attempt_number), 0) + 1 AS number FROM publish_attempts WHERE slot_id = ?").get(slotId).number;
    const timestamp = iso();
    database.prepare(`
      INSERT INTO publish_attempts (id, slot_id, attempt_number, started_at, ended_at, outcome, error_code, external_id, url)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, slotId, number, timestamp, outcome === "started" ? null : timestamp, outcome, code, receipt?.external_id || null, receipt?.url || null);
    return id;
  }

  function finish(id, outcome, code = null, receipt) {
    database.prepare(`
      UPDATE publish_attempts SET ended_at = ?, outcome = ?, error_code = ?, external_id = ?, url = ?
      WHERE id = ? AND outcome = 'started'
    `).run(iso(), outcome, code, receipt?.externalId || null, receipt?.url || null, id);
  }

  function blocked(slot, code, message, status = 409) {
    attempt(slot.id, "blocked", code);
    return { error: new HttpError(status, message, [{ code }]) };
  }

  function claim(id) {
    return inTransaction(database, () => {
      const slot = getSlot(database, id);
      const receipt = receiptFor(slot.idempotency_key);
      if (receipt) {
        attempt(id, "reused", null, receipt);
        return { receipt, created: false };
      }
      if (slot.state === "cancelled") return blocked(slot, "SLOT_CANCELLED", "Cancelled slots cannot publish");
      if (slot.state === "failed") return blocked(slot, "PERMANENT_FAILURE", "This slot has a permanent failure; inspect publish history");
      const variant = getVariant(database, slot.variant_id);
      if (variant.status !== "approved" || variant.approved_revision !== slot.approved_revision || variant.revision !== slot.approved_revision || variant.text !== slot.text || variant.profile !== slot.profile) {
        return blocked(slot, "APPROVAL_REQUIRED", "Only the unchanged approved snapshot can publish");
      }
      try { assertValidVariant(slot.profile, slot.text); }
      catch { return blocked(slot, "CONSTRAINT_VIOLATION", "The approved snapshot no longer passes validation", 422); }
      if (Date.parse(slot.due_at) > now()) return blocked(slot, "SLOT_NOT_DUE", "Slot is not due yet");
      if (slot.state === "claimed" && Date.parse(slot.lease_expires_at) > now()) return blocked(slot, "PUBLISH_IN_PROGRESS", "Publish is already in progress");
      if (slot.next_attempt_at && Date.parse(slot.next_attempt_at) > now()) return blocked(slot, "RETRY_NOT_DUE", "Wait until next_attempt_at before retrying");

      let publisher;
      try { publisher = publisherFactory(slot.publisher); }
      catch { return blocked(slot, "PUBLISHER_UNAVAILABLE", "Publisher configuration is unavailable", 503); }
      if (slot.state === "claimed") {
        database.prepare(`UPDATE publish_attempts SET outcome = 'interrupted', error_code = 'LEASE_EXPIRED', ended_at = ?
          WHERE slot_id = ? AND outcome = 'started'`).run(iso(), id);
      }
      const policy = publisher.safeRetryWindowMs;
      const retryWindow = policy === Infinity ? Infinity : Number.isFinite(policy) && policy > 0 ? policy : 0;
      // A later known rejection cannot resolve an earlier ambiguous acceptance.
      const priorUncertainty = database.prepare("SELECT 1 FROM publish_attempts WHERE slot_id = ? AND outcome IN ('uncertain', 'interrupted') LIMIT 1").get(id);
      if ((["claimed", "needs_reconciliation"].includes(slot.state) || priorUncertainty) && Number.isFinite(retryWindow)) {
        const first = Date.parse(slot.first_attempt_at);
        if (!Number.isFinite(first) || now() - first >= retryWindow) {
          database.prepare("UPDATE slots SET state = 'needs_reconciliation', lease_owner = NULL, lease_expires_at = NULL, next_attempt_at = NULL, updated_at = ? WHERE id = ?").run(iso(), id);
          return blocked(slot, "RECONCILIATION_REQUIRED", "Remote outcome is unresolved and the safe retry window has expired");
        }
      }
      const owner = randomUUID();
      const attemptId = attempt(id, "started");
      database.prepare(`
        UPDATE slots SET state = 'claimed', lease_owner = ?, lease_expires_at = ?,
          first_attempt_at = COALESCE(first_attempt_at, ?), next_attempt_at = NULL, updated_at = ? WHERE id = ?
      `).run(owner, new Date(now() + leaseMs).toISOString(), iso(), iso(), id);
      return { slot, owner, attemptId, publisher };
    });
  }

  function fail(decision, error) {
    const failure = error instanceof PublishError ? error : new PublishError("ADAPTER_OUTCOME_UNCERTAIN");
    inTransaction(database, () => {
      finish(decision.attemptId, failure.kind === "retryable" ? "retryable_failure" : failure.kind === "permanent" ? "permanent_failure" : "uncertain", failure.code);
      const current = getSlot(database, decision.slot.id);
      if (current.lease_owner !== decision.owner) return;
      const state = failure.kind === "retryable" ? "queued" : failure.kind === "permanent" ? "failed" : "needs_reconciliation";
      const number = database.prepare("SELECT attempt_number FROM publish_attempts WHERE id = ?").get(decision.attemptId).attempt_number;
      const backoff = Math.min(60000, 1000 * 2 ** Math.min(number - 1, 6));
      const retryAt = state === "failed" ? null : new Date(now() + Math.max(backoff, failure.retryAfterMs)).toISOString();
      database.prepare("UPDATE slots SET state = ?, lease_owner = NULL, lease_expires_at = NULL, next_attempt_at = ?, updated_at = ? WHERE id = ?")
        .run(state, retryAt, iso(), decision.slot.id);
    });
    return new HttpError(failure.kind === "uncertain" ? 502 : 503, "Publishing did not complete; inspect publish history", [{ code: failure.code }]);
  }

  async function publishSlot(id) {
    const decision = claim(id);
    if (decision.error) throw decision.error;
    if (decision.receipt) return decision;
    let result;
    try {
      result = await decision.publisher.publish({ text: decision.slot.text, idempotencyKey: decision.slot.idempotency_key, target: decision.slot.target });
      if (typeof result?.externalId !== "string" || !result.externalId || typeof result.url !== "string" || !result.url) throw new PublishError("ADAPTER_RECEIPT_INVALID");
    } catch (error) { throw fail(decision, error); }

    let committed;
    try {
      committed = inTransaction(database, () => {
        const existing = receiptFor(decision.slot.idempotency_key);
        if (existing) {
          finish(decision.attemptId, "reused", null, result);
          return { receipt: existing, created: false };
        }
        const current = getSlot(database, id);
        if (current.lease_owner !== decision.owner) {
          finish(decision.attemptId, "uncertain", "LEASE_LOST", result);
          return { error: new HttpError(409, "Publish lease changed; inspect history and retry safely", [{ code: "LEASE_LOST" }]) };
        }
        database.prepare(`
          INSERT INTO publish_receipts (idempotency_key, slot_id, publisher, target, external_id, url, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(current.idempotency_key, id, current.publisher, current.target, result.externalId, result.url, iso());
        finish(decision.attemptId, "success", null, result);
        database.prepare("UPDATE slots SET state = 'published', lease_owner = NULL, lease_expires_at = NULL, next_attempt_at = NULL, updated_at = ? WHERE id = ?").run(iso(), id);
        database.prepare("UPDATE variants SET status = 'published', updated_at = ? WHERE id = ? AND revision = ?").run(iso(), current.variant_id, current.approved_revision);
        return { receipt: receiptFor(current.idempotency_key), created: true };
      });
    } catch { throw fail(decision, new PublishError("RECEIPT_WRITE_UNCERTAIN")); }
    if (committed.error) throw committed.error;
    return committed;
  }

  function reconcileSlot(id, input) {
    if (input.confirm !== true || typeof input.note !== "string" || !input.note.trim() || input.note.length > 500 || typeof input.external_id !== "string" || !input.external_id || typeof input.url !== "string" || !input.url) {
      throw new HttpError(400, "Supply external_id, url, confirm: true, and a non-empty note of at most 500 characters after checking the remote message");
    }
    return inTransaction(database, () => {
      const slot = getSlot(database, id);
      const existing = receiptFor(slot.idempotency_key);
      if (existing) {
        if (existing.external_id !== input.external_id || existing.url !== input.url) throw new HttpError(409, "A different receipt already exists");
        return { receipt: existing, created: false };
      }
      if (slot.state !== "needs_reconciliation") throw new HttpError(409, "Only an unresolved slot without an active lease can be reconciled");
      const variant = getVariant(database, slot.variant_id);
      if (variant.status !== "approved" || variant.revision !== slot.approved_revision || variant.approved_revision !== slot.approved_revision || variant.text !== slot.text || variant.profile !== slot.profile) throw new HttpError(409, "The original approved snapshot must still match");
      let result;
      try { result = publisherFactory(slot.publisher).validateReceipt({ externalId: input.external_id, url: input.url, target: slot.target, text: slot.text, idempotencyKey: slot.idempotency_key }); }
      catch { throw new HttpError(422, "Receipt does not match this publisher and destination"); }
      database.prepare("INSERT INTO publish_receipts (idempotency_key, slot_id, publisher, target, external_id, url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(slot.idempotency_key, id, slot.publisher, slot.target, result.externalId, result.url, iso());
      database.prepare("INSERT INTO reconciliations (slot_id, external_id, url, note, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(id, result.externalId, result.url, input.note.trim(), iso());
      attempt(id, "success", "OPERATOR_CONFIRMED", { external_id: result.externalId, url: result.url });
      database.prepare("UPDATE slots SET state = 'published', lease_owner = NULL, lease_expires_at = NULL, next_attempt_at = NULL, updated_at = ? WHERE id = ?").run(iso(), id);
      database.prepare("UPDATE variants SET status = 'published', updated_at = ? WHERE id = ?").run(iso(), slot.variant_id);
      return { receipt: receiptFor(slot.idempotency_key), created: true };
    });
  }

  return { publishSlot, reconcileSlot };
}

function publishHistory(database, slotId) {
  return database.prepare(`
    SELECT a.*, s.variant_id, s.profile, s.publisher FROM publish_attempts a
    JOIN slots s ON s.id = a.slot_id
    ${slotId ? "WHERE a.slot_id = ?" : ""}
    ORDER BY a.started_at, a.slot_id, a.attempt_number
  `).all(...(slotId ? [slotId] : []));
}

module.exports = { createPublishingService, publishHistory };

const { randomUUID, createHash } = require("node:crypto");
const { inTransaction } = require("./db");
const { HttpError } = require("./errors");
const { getVariant } = require("./store");
const { assertValidVariant } = require("./profiles");
const { publisherBinding } = require("./publisher-config");

function normalizeDueAt(value) {
  const match = typeof value === "string" && value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,3})?(Z|[+-](\d{2}):(\d{2}))$/u);
  const invalid = () => { throw new HttpError(400, "due_at must be a valid ISO timestamp with seconds and an explicit timezone"); };
  if (!match) return invalid();
  const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
  const [year, month, day, hour, minute, second] = [yearText, monthText, dayText, hourText, minuteText, secondText].map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > days[month - 1] || hour > 23 || minute > 59 || second > 59) return invalid();
  if (match[8] !== "Z" && (Number(match[9]) > 14 || Number(match[10]) > 59 || (Number(match[9]) === 14 && Number(match[10]) !== 0))) return invalid();
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return invalid();
  return new Date(timestamp).toISOString();
}

function getSlot(database, id) {
  const slot = database.prepare("SELECT * FROM slots WHERE id = ?").get(id);
  if (!slot) throw new HttpError(404, "Slot not found");
  return slot;
}

function getActiveSlot(database, variantId) {
  return database.prepare(`
    SELECT * FROM slots WHERE variant_id = ?
    AND state IN ('queued', 'claimed', 'needs_reconciliation')
  `).get(variantId);
}

function scheduleVariant(database, variantId, input, { bindingFor = publisherBinding, now = Date.now } = {}) {
  const dueAt = normalizeDueAt(input.due_at);
  return inTransaction(database, () => {
    const variant = getVariant(database, variantId);
    const existing = database.prepare("SELECT * FROM slots WHERE variant_id = ? AND due_at = ?").get(variantId, dueAt);
    if (existing && existing.state !== "cancelled") {
      if (!["approved", "published"].includes(variant.status) || variant.approved_revision !== variant.revision || existing.approved_revision !== variant.revision) {
        throw new HttpError(409, "Only the currently approved revision can be scheduled");
      }
      // This is a receipt of the existing job, not another enqueue, even after it becomes due.
      return { slot: existing, created: false };
    }
    if (variant.status !== "approved" || variant.approved_revision !== variant.revision) {
      throw new HttpError(409, "Only the currently approved revision can be scheduled");
    }
    assertValidVariant(variant.profile, variant.text);
    if (existing) throw new HttpError(409, "That slot was cancelled; choose a different due_at");
    if (Date.parse(dueAt) <= now()) throw new HttpError(400, "due_at must be in the future");
    if (getActiveSlot(database, variantId)) throw new HttpError(409, "Variant already has an active slot; cancel it first");
    const binding = bindingFor(variant.profile);
    const id = randomUUID();
    const createdAt = new Date(now()).toISOString();
    const key = createHash("sha256").update(`${variantId}\n${dueAt}`).digest("hex");
    database.prepare(`
      INSERT INTO slots (id, variant_id, due_at, approved_revision, profile, text, publisher, target, idempotency_key, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, variantId, dueAt, variant.revision, variant.profile, variant.text, binding.publisher, binding.target, key, createdAt, createdAt);
    return { slot: getSlot(database, id), created: true };
  });
}

function listSlots(database) {
  return database.prepare("SELECT * FROM slots ORDER BY due_at, id").all();
}

function cancelSlot(database, id) {
  return inTransaction(database, () => {
    const slot = getSlot(database, id);
    if (slot.state === "cancelled") return slot;
    if (slot.state !== "queued") throw new HttpError(409, "Only a queued slot can be cancelled");
    const now = new Date().toISOString();
    database.prepare("UPDATE slots SET state = 'cancelled', cancelled_at = ?, updated_at = ? WHERE id = ?").run(now, now, id);
    return getSlot(database, id);
  });
}

module.exports = { normalizeDueAt, getSlot, getActiveSlot, scheduleVariant, listSlots, cancelSlot };

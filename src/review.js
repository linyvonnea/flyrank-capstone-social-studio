const { inTransaction } = require("./db");
const { HttpError } = require("./errors");
const { getVariant } = require("./store");
const { getActiveSlot } = require("./slots");
const { assertValidVariant } = require("./profiles");

function reviewedVariant(database, id, revision) {
  const variant = getVariant(database, id);
  if (!Number.isInteger(revision) || revision < 1) throw new HttpError(400, "revision must be a positive integer from the variant you reviewed");
  if (variant.revision !== revision) throw new HttpError(409, "Variant changed; fetch the latest revision before reviewing it");
  if (variant.status === "published") throw new HttpError(409, "Published variants cannot be changed");
  return variant;
}

function assertUnscheduled(database, id) {
  if (getActiveSlot(database, id)) throw new HttpError(409, "Variant has an active slot; cancel it before editing or rejecting");
}

function editVariant(database, id, input) {
  return inTransaction(database, () => {
    const variant = reviewedVariant(database, id, input.revision);
    assertUnscheduled(database, id);
    assertValidVariant(variant.profile, input.text);
    database.prepare(`
      UPDATE variants SET text = ?, revision = revision + 1, status = 'draft',
        approved_revision = NULL, updated_at = ? WHERE id = ?
    `).run(input.text, new Date().toISOString(), id);
    return getVariant(database, id);
  });
}

function approveVariant(database, id, input) {
  return inTransaction(database, () => {
    const variant = reviewedVariant(database, id, input.revision);
    assertValidVariant(variant.profile, variant.text);
    if (variant.status === "approved" && variant.approved_revision === variant.revision) return variant;
    assertUnscheduled(database, id);
    database.prepare("UPDATE variants SET status = 'approved', approved_revision = revision, updated_at = ? WHERE id = ?")
      .run(new Date().toISOString(), id);
    return getVariant(database, id);
  });
}

function rejectVariant(database, id, input) {
  return inTransaction(database, () => {
    const variant = reviewedVariant(database, id, input.revision);
    assertUnscheduled(database, id);
    if (variant.status === "rejected") return variant;
    database.prepare("UPDATE variants SET status = 'rejected', approved_revision = NULL, updated_at = ? WHERE id = ?")
      .run(new Date().toISOString(), id);
    return getVariant(database, id);
  });
}

module.exports = { editVariant, approveVariant, rejectVariant };

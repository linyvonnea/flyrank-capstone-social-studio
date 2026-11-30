const { randomUUID } = require("node:crypto");
const { inTransaction } = require("./db");
const { HttpError } = require("./errors");
const { PROFILES, characterCount, assertValidVariant } = require("./profiles");
const { generateText } = require("./generator");

function requireText(value, field, limit) {
  if (typeof value !== "string" || !value.trim() || characterCount(value) > limit) {
    throw new HttpError(400, `${field} must be nonblank text of at most ${limit} characters`);
  }
}

function createPost(database, input, id = randomUUID()) {
  requireText(input.title, "title", 160);
  requireText(input.markdown, "markdown", 100000);
  database.prepare("INSERT INTO posts (id, title, markdown, created_at) VALUES (?, ?, ?, ?)")
    .run(id, input.title.trim(), input.markdown, new Date().toISOString());
  return getPost(database, id);
}

function getPost(database, id) {
  const post = database.prepare("SELECT * FROM posts WHERE id = ?").get(id);
  if (!post) throw new HttpError(404, "Post not found");
  return post;
}

function getVariant(database, id) {
  const variant = database.prepare("SELECT * FROM variants WHERE id = ?").get(id);
  if (!variant) throw new HttpError(404, "Variant not found");
  return variant;
}

function listVariants(database, postId) {
  getPost(database, postId);
  return database.prepare("SELECT * FROM variants WHERE post_id = ? ORDER BY profile").all(postId);
}

function insertVariant(database, postId, profile, text) {
  const id = randomUUID();
  const now = new Date().toISOString();
  database.prepare(`
    INSERT INTO variants (id, post_id, profile, text, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, postId, profile, text, now, now);
  return getVariant(database, id);
}

function generateStoredVariants(database, postId) {
  return inTransaction(database, () => {
    const storedPost = getPost(database, postId);
    const existing = listVariants(database, postId);
    const missing = Object.keys(PROFILES).filter((profile) => !existing.some((variant) => variant.profile === profile));
    const candidates = missing.map((profile) => ({ profile, text: generateText(profile, storedPost) }));
    // Validate the whole batch before saving any draft.
    for (const candidate of candidates) assertValidVariant(candidate.profile, candidate.text);
    for (const candidate of candidates) insertVariant(database, postId, candidate.profile, candidate.text);
    return { postId, createdCount: candidates.length, variants: listVariants(database, postId) };
  });
}

function createManualVariant(database, postId, input) {
  return inTransaction(database, () => {
    getPost(database, postId);
    assertValidVariant(input.profile, input.text);
    const existing = database.prepare("SELECT id FROM variants WHERE post_id = ? AND profile = ?").get(postId, input.profile);
    if (existing) throw new HttpError(409, "This post already has a variant for that profile");
    return insertVariant(database, postId, input.profile, input.text);
  });
}

module.exports = { createPost, getPost, getVariant, listVariants, generateStoredVariants, createManualVariant };

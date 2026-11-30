const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { openDatabase } = require("../src/db");
const { createApp } = require("../src/app");
const { createPost, generateStoredVariants } = require("../src/store");
const { normalizeDueAt, scheduleVariant } = require("../src/slots");
const { publisherBinding } = require("../src/publisher-config");
const { request } = require("./helpers/request");
const sample = require("../examples/sample-post.json");

const FUTURE = "2099-01-01T00:00:00.000Z";
const LATER = "2099-01-02T00:00:00.000Z";
const localBinding = () => ({ publisher: "mock_x", target: "local" });

function setup(context, publisherFor = localBinding) {
  const database = openDatabase(":memory:");
  context.after(() => database.close());
  const post = createPost(database, sample);
  const variants = generateStoredVariants(database, post.id).variants;
  const variant = variants.find((item) => item.profile === "x");
  return { database, app: createApp({ database, publisherFor }), variant, route: `/variants/${variant.id}` };
}
const slotCount = (database) => database.prepare("SELECT COUNT(*) AS count FROM slots").get().count;

test("draft and rejected variants cannot be scheduled", async (context) => {
  const { app, database, route } = setup(context);
  const draft = await request(app, "POST", `${route}/slots`, { due_at: FUTURE });
  assert.equal(draft.status, 409);
  assert.match(draft.body.error, /approved revision/);
  assert.equal((await request(app, "POST", `${route}/reject`, { revision: 1 })).status, 200);
  assert.equal((await request(app, "POST", `${route}/slots`, { due_at: FUTURE })).status, 409);
  assert.equal(slotCount(database), 0);
});

test("approval records the exact revision and permits a frozen scheduled snapshot", async (context) => {
  const { app, route, variant } = setup(context);
  const approved = await request(app, "POST", `${route}/approve`, { revision: 1 });
  assert.equal(approved.status, 200);
  assert.equal(approved.body.status, "approved");
  assert.equal(approved.body.approved_revision, 1);
  const repeated = await request(app, "POST", `${route}/approve`, { revision: 1 });
  assert.deepEqual(repeated.body, approved.body);
  const scheduled = await request(app, "POST", `${route}/slots`, { due_at: FUTURE });
  assert.equal(scheduled.status, 201);
  assert.equal(scheduled.body.state, "queued");
  assert.equal(scheduled.body.variant_id, variant.id);
  assert.equal(scheduled.body.approved_revision, 1);
  assert.equal(scheduled.body.text, approved.body.text);
  assert.equal(scheduled.body.publisher, "mock_x");
  assert.equal(scheduled.body.target, "local");
  assert.match(scheduled.body.idempotency_key, /^[0-9a-f]{64}$/);
});

test("editing approved text resets approval; stale review decisions are refused", async (context) => {
  const { app, route } = setup(context);
  await request(app, "POST", `${route}/approve`, { revision: 1 });
  const edited = await request(app, "PATCH", route, { revision: 1, text: "Quick take: An edited summary. #Build" });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.revision, 2);
  assert.equal(edited.body.status, "draft");
  assert.equal(edited.body.approved_revision, null);
  assert.equal((await request(app, "POST", `${route}/slots`, { due_at: FUTURE })).status, 409);
  for (const action of ["approve", "reject"]) {
    const stale = await request(app, "POST", `${route}/${action}`, { revision: 1 });
    assert.equal(stale.status, 409);
    assert.match(stale.body.error, /latest revision/);
  }
  assert.equal((await request(app, "PATCH", route, { revision: 1, text: "Quick take: Stale edit." })).status, 409);
  await request(app, "POST", `${route}/approve`, { revision: 2 });
  const scheduled = await request(app, "POST", `${route}/slots`, { due_at: FUTURE });
  assert.equal(scheduled.status, 201);
  assert.equal(scheduled.body.approved_revision, 2);
  assert.equal(scheduled.body.text, edited.body.text);
});

test("an invalid edit leaves approved content and its revision unchanged", async (context) => {
  const { app, route } = setup(context);
  const approved = await request(app, "POST", `${route}/approve`, { revision: 1 });
  const invalid = await request(app, "PATCH", route, { revision: 1, text: "Quick take: Bad tags. #one #two #three" });
  assert.equal(invalid.status, 422);
  assert.ok(invalid.body.details.some((detail) => detail.rule === "max_hashtags"));
  assert.deepEqual((await request(app, "GET", route)).body, approved.body);
});

test("review endpoints require a revision and cannot accept spoofed status fields", async (context) => {
  const { app, route } = setup(context);
  for (const revision of [undefined, 0, -1, 1.5, "1"]) {
    assert.equal((await request(app, "POST", `${route}/approve`, { revision })).status, 400);
  }
  assert.equal((await request(app, "POST", `${route}/approve`, { revision: 1, status: "published" })).status, 400);
  assert.equal((await request(app, "PATCH", route, { revision: 1, text: "Quick take: Valid.", approved_revision: 1 })).status, 400);
  assert.equal((await request(app, "GET", route)).body.status, "draft");
});

test("rejection clears approval, is repeatable, and can be followed by a new decision", async (context) => {
  const { app, route } = setup(context);
  await request(app, "POST", `${route}/approve`, { revision: 1 });
  const rejected = await request(app, "POST", `${route}/reject`, { revision: 1 });
  assert.equal(rejected.body.status, "rejected");
  assert.equal(rejected.body.approved_revision, null);
  assert.deepEqual((await request(app, "POST", `${route}/reject`, { revision: 1 })).body, rejected.body);
  assert.equal((await request(app, "POST", `${route}/approve`, { revision: 1 })).body.status, "approved");
});

test("queued content is locked until its slot is cancelled", async (context) => {
  const { app, route } = setup(context);
  await request(app, "POST", `${route}/approve`, { revision: 1 });
  const slot = (await request(app, "POST", `${route}/slots`, { due_at: FUTURE })).body;
  const edit = { revision: 1, text: "Quick take: Revised after cancellation." };
  assert.equal((await request(app, "PATCH", route, edit)).status, 409);
  assert.equal((await request(app, "POST", `${route}/reject`, { revision: 1 })).status, 409);
  const cancelled = await request(app, "POST", `/slots/${slot.id}/cancel`);
  assert.equal(cancelled.body.state, "cancelled");
  assert.ok(cancelled.body.cancelled_at);
  assert.deepEqual((await request(app, "POST", `/slots/${slot.id}/cancel`)).body, cancelled.body);
  assert.equal((await request(app, "PATCH", route, edit)).body.status, "draft");
  assert.equal((await request(app, "GET", `/slots/${slot.id}`)).body.text, slot.text);
});

test("equivalent UTC slots reuse one ID, and a different active time is refused", async (context) => {
  const { app, database, route, variant } = setup(context);
  await request(app, "POST", `${route}/approve`, { revision: 1 });
  const first = await request(app, "POST", `${route}/slots`, { due_at: FUTURE });
  const second = await request(app, "POST", `${route}/slots`, { due_at: "2099-01-01T08:00:00+08:00" });
  assert.equal(first.status, 201);
  assert.equal(second.status, 200);
  assert.deepEqual(second.body, first.body);
  assert.equal((await request(app, "POST", `${route}/slots`, { due_at: LATER })).status, 409);
  const afterDue = scheduleVariant(database, variant.id, { due_at: FUTURE }, { now: () => Date.parse(FUTURE) + 1000 });
  assert.equal(afterDue.created, false);
  assert.equal(afterDue.slot.id, first.body.id);
  assert.equal(slotCount(database), 1);
});

test("simultaneous schedule requests create one active slot", async (context) => {
  const { app, database, route } = setup(context);
  await request(app, "POST", `${route}/approve`, { revision: 1 });
  const responses = await Promise.all([
    request(app, "POST", `${route}/slots`, { due_at: FUTURE }),
    request(app, "POST", `${route}/slots`, { due_at: FUTURE }),
  ]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 201]);
  assert.equal(responses[0].body.id, responses[1].body.id);
  assert.equal(slotCount(database), 1);
});

test("invalid, impossible, timezone-free, and past schedule dates are refused", async (context) => {
  const { app, database, route } = setup(context);
  await request(app, "POST", `${route}/approve`, { revision: 1 });
  for (const due_at of [undefined, 123, "bad", "2099-02-30T00:00:00Z", "2099-13-01T00:00:00Z", "2099-01-01T24:00:00Z", "2099-01-01T00:00:00", "2099-01-01T00:00:00+15:00", "2000-01-01T00:00:00Z"]) {
    assert.equal((await request(app, "POST", `${route}/slots`, { due_at })).status, 400, String(due_at));
  }
  assert.equal(slotCount(database), 0);
  assert.equal(normalizeDueAt("2000-02-29T00:00:00Z"), "2000-02-29T00:00:00.000Z");
  assert.throws(() => normalizeDueAt("2100-02-29T00:00:00Z"));
});

test("approval and scheduling both revalidate stored content", async (context) => {
  const { app, database, route, variant } = setup(context);
  database.prepare("UPDATE variants SET text = ? WHERE id = ?").run("Wrong tone", variant.id);
  assert.equal((await request(app, "POST", `${route}/approve`, { revision: 1 })).status, 422);
  database.prepare("UPDATE variants SET text = ? WHERE id = ?").run(variant.text, variant.id);
  await request(app, "POST", `${route}/approve`, { revision: 1 });
  database.prepare("UPDATE variants SET text = ? WHERE id = ?").run("Wrong tone", variant.id);
  assert.equal((await request(app, "POST", `${route}/slots`, { due_at: FUTURE })).status, 422);
  assert.equal(slotCount(database), 0);
});

test("a mismatched approval revision cannot schedule", async (context) => {
  const { app, database, route, variant } = setup(context);
  await request(app, "POST", `${route}/approve`, { revision: 1 });
  database.prepare("UPDATE variants SET revision = 2 WHERE id = ?").run(variant.id);
  assert.equal((await request(app, "POST", `${route}/slots`, { due_at: FUTURE })).status, 409);
  assert.equal(slotCount(database), 0);
});

test("configuration changes do not retarget an existing queued snapshot", async (context) => {
  let binding = { publisher: "mock_x", target: "first-local-target" };
  let calls = 0;
  const { app, route } = setup(context, () => { calls++; return binding; });
  await request(app, "POST", `${route}/approve`, { revision: 1 });
  const first = await request(app, "POST", `${route}/slots`, { due_at: FUTURE });
  binding = { publisher: "mock_linkedin", target: "second-local-target" };
  const repeated = await request(app, "POST", `${route}/slots`, { due_at: FUTURE });
  assert.equal(repeated.body.publisher, "mock_x");
  assert.equal(repeated.body.target, "first-local-target");
  assert.equal(repeated.body.idempotency_key, first.body.idempotency_key);
  assert.equal(calls, 1);
});

test("cancelled slot keys cannot be reused for revised content", async (context) => {
  const { app, route } = setup(context);
  await request(app, "POST", `${route}/approve`, { revision: 1 });
  const first = (await request(app, "POST", `${route}/slots`, { due_at: FUTURE })).body;
  await request(app, "POST", `/slots/${first.id}/cancel`);
  await request(app, "PATCH", route, { revision: 1, text: "Quick take: Revised text." });
  await request(app, "POST", `${route}/approve`, { revision: 2 });
  assert.equal((await request(app, "POST", `${route}/slots`, { due_at: FUTURE })).status, 409);
  const next = await request(app, "POST", `${route}/slots`, { due_at: LATER });
  assert.equal(next.status, 201);
  assert.notEqual(next.body.idempotency_key, first.idempotency_key);
  assert.equal(next.body.approved_revision, 2);
});

test("claimed slots cannot be cancelled and published variants are immutable", async (context) => {
  const { app, database, route, variant } = setup(context);
  await request(app, "POST", `${route}/approve`, { revision: 1 });
  const slot = (await request(app, "POST", `${route}/slots`, { due_at: FUTURE })).body;
  database.prepare("UPDATE slots SET state = 'claimed' WHERE id = ?").run(slot.id);
  assert.equal((await request(app, "POST", `/slots/${slot.id}/cancel`)).status, 409);
  database.prepare("UPDATE slots SET state = 'published' WHERE id = ?").run(slot.id);
  database.prepare("UPDATE variants SET status = 'published' WHERE id = ?").run(variant.id);
  for (const action of ["approve", "reject"]) assert.equal((await request(app, "POST", `${route}/${action}`, { revision: 1 })).status, 409);
  assert.equal((await request(app, "PATCH", route, { revision: 1, text: "Quick take: New content." })).status, 409);
  assert.equal((await request(app, "POST", `${route}/slots`, { due_at: LATER })).status, 409);
  assert.equal((await request(app, "POST", `${route}/slots`, { due_at: FUTURE })).body.id, slot.id);
});

test("calendar and slot lookup work; unknown review and slot IDs return 404", async (context) => {
  const { app, route } = setup(context);
  assert.deepEqual((await request(app, "GET", "/slots")).body, { slots: [] });
  await request(app, "POST", `${route}/approve`, { revision: 1 });
  const slot = (await request(app, "POST", `${route}/slots`, { due_at: FUTURE })).body;
  assert.deepEqual((await request(app, "GET", `/slots/${slot.id}`)).body, slot);
  assert.equal((await request(app, "GET", "/slots")).body.slots.length, 1);
  for (const action of ["approve", "reject"]) assert.equal((await request(app, "POST", `/variants/missing/${action}`, { revision: 1 })).status, 404);
  assert.equal((await request(app, "PATCH", "/variants/missing", { revision: 1, text: "Quick take: Content." })).status, 404);
  assert.equal((await request(app, "POST", "/variants/missing/slots", { due_at: FUTURE })).status, 404);
  assert.equal((await request(app, "GET", "/slots/missing")).status, 404);
  assert.equal((await request(app, "POST", "/slots/missing/cancel")).status, 404);
});

test("publisher configuration defaults to local bindings and refuses unavailable adapters", () => {
  assert.deepEqual(publisherBinding("mastodon", {}), { publisher: "mock_x", target: "local" });
  assert.deepEqual(publisherBinding("x", { PUBLISHER_X: "mock_linkedin" }), { publisher: "mock_linkedin", target: "local" });
  assert.throws(() => publisherBinding("mastodon", { PUBLISHER_MASTODON: "mastodon" }), (error) => error.status === 503);
});

test("adding the slots schema preserves older posts and persists approved schedules", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "social-review-test-"));
  const filename = path.join(directory, "studio.db");
  let database;
  try {
    database = openDatabase(filename);
    const post = createPost(database, sample);
    const variant = generateStoredVariants(database, post.id).variants.find((item) => item.profile === "x");
    // Simulate the Phase 2 schema, which has no slots table.
    database.exec("DROP TABLE slots");
    database.close();
    database = openDatabase(filename);
    const app = createApp({ database, publisherFor: localBinding });
    assert.equal((await request(app, "GET", `/posts/${post.id}`)).body.markdown, sample.markdown);
    await request(app, "POST", `/variants/${variant.id}/approve`, { revision: 1 });
    const slot = (await request(app, "POST", `/variants/${variant.id}/slots`, { due_at: FUTURE })).body;
    database.close();
    database = openDatabase(filename);
    const persisted = database.prepare("SELECT * FROM slots WHERE id = ?").get(slot.id);
    assert.equal(persisted.state, "queued");
    assert.equal(persisted.text, variant.text);
    assert.equal(persisted.idempotency_key, slot.idempotency_key);
    assert.equal(database.prepare("SELECT status FROM variants WHERE id = ?").get(variant.id).status, "approved");
  } finally {
    if (database?.isOpen) database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

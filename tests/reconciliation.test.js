const test = require("node:test");
const assert = require("node:assert/strict");
const { openDatabase } = require("../src/db");
const { createApp } = require("../src/app");
const { createPost, createManualVariant } = require("../src/store");
const { approveVariant } = require("../src/review");
const { scheduleVariant, getSlot } = require("../src/slots");
const { createPublishingService, publishHistory } = require("../src/publishing");
const { MockXPublisher } = require("../src/publishers/mock");
const { MastodonPublisher, mastodonTarget } = require("../src/publishers/mastodon");
const { PublishError } = require("../src/publishers/social-publisher");
const { request } = require("./helpers/request");

async function unresolved(context) {
  const database = openDatabase(":memory:");
  context.after(() => database.close());
  let time = Date.parse("2030-01-01T00:00:00Z");
  const now = () => time;
  const post = createPost(database, { title: "Reconciliation", markdown: "Inspect an uncertain delivery before recording its receipt." });
  const variant = createManualVariant(database, post.id, { profile: "x", text: "Quick take: Inspect uncertain delivery. #Build" });
  approveVariant(database, variant.id, { revision: 1 });
  const slot = scheduleVariant(database, variant.id, { due_at: new Date(time + 1000).toISOString() }, { now, bindingFor: () => ({ publisher: "mock_x", target: "local" }) }).slot;
  const adapter = new MockXPublisher(database);
  const send = adapter.publish.bind(adapter);
  let calls = 0;
  adapter.publish = async (input) => { calls++; await send(input); throw new PublishError("TRANSPORT_UNCERTAIN"); };
  const service = createPublishingService({ database, now, publisherFactory: () => adapter });
  time += 2000;
  await assert.rejects(service.publishSlot(slot.id));
  const remote = database.prepare("SELECT * FROM mock_posts").get();
  const body = { external_id: remote.id, url: `/mock-posts/${remote.id}`, confirm: true, note: "Checked the exact approved text and destination in the remote preview." };
  return { database, slot, variant, service, body, app: createApp({ database, publishingService: service }), calls: () => calls };
}

test("operator confirmation records an existing post without publishing again", async (context) => {
  const f = await unresolved(context);
  const result = await request(f.app, "POST", `/slots/${f.slot.id}/reconcile`, f.body);
  assert.equal(result.status, 201);
  assert.equal(result.body.external_id, f.body.external_id);
  assert.equal(getSlot(f.database, f.slot.id).state, "published");
  assert.equal(f.database.prepare("SELECT status FROM variants WHERE id = ?").get(f.variant.id).status, "published");
  assert.equal((await f.service.publishSlot(f.slot.id)).created, false);
  assert.equal(f.calls(), 1);
  const history = publishHistory(f.database);
  assert.deepEqual(history.map((item) => item.outcome), ["uncertain", "success", "reused"]);
  assert.equal(history[1].error_code, "OPERATOR_CONFIRMED");
  assert.equal(f.database.prepare("SELECT note FROM reconciliations").get().note, f.body.note);
});

test("reconciliation requires an explicit observation and matching receipt", async (context) => {
  const f = await unresolved(context);
  for (const body of [{ ...f.body, confirm: false }, { ...f.body, note: "" }, { ...f.body, note: "x".repeat(501) }]) {
    assert.equal((await request(f.app, "POST", `/slots/${f.slot.id}/reconcile`, body)).status, 400);
  }
  for (const body of [{ ...f.body, external_id: "missing" }, { ...f.body, url: "https://other.example/post" }]) {
    assert.equal((await request(f.app, "POST", `/slots/${f.slot.id}/reconcile`, body)).status, 422);
  }
  assert.equal(f.database.prepare("SELECT COUNT(*) AS n FROM publish_receipts").get().n, 0);
  assert.equal(f.calls(), 1);
});

test("active claims cannot be reconciled and repeated confirmation creates one success", async (context) => {
  const f = await unresolved(context);
  f.database.prepare("UPDATE slots SET state = 'claimed' WHERE id = ?").run(f.slot.id);
  assert.equal((await request(f.app, "POST", `/slots/${f.slot.id}/reconcile`, f.body)).status, 409);
  f.database.prepare("UPDATE slots SET state = 'needs_reconciliation' WHERE id = ?").run(f.slot.id);
  const results = await Promise.all([request(f.app, "POST", `/slots/${f.slot.id}/reconcile`, f.body), request(f.app, "POST", `/slots/${f.slot.id}/reconcile`, f.body)]);
  assert.deepEqual(results.map((item) => item.status).sort(), [200, 201]);
  assert.equal(publishHistory(f.database).filter((item) => item.outcome === "success").length, 1);
  assert.equal((await request(f.app, "POST", `/slots/${f.slot.id}/reconcile`, { ...f.body, external_id: "different" })).status, 409);
});

test("Mastodon operator receipts must identify a message on the frozen instance", () => {
  let calls = 0;
  const adapter = new MastodonPublisher({ fetchImpl: () => { calls++; throw new Error("No network during operator attestation"); } });
  const target = mastodonTarget({ MASTODON_BASE_URL: "https://instance.example", MASTODON_ACCOUNT_ID: "42" });
  const valid = { externalId: "123", url: "https://instance.example/@test/123", target };
  assert.equal(adapter.validateReceipt(valid).externalId, "123");
  for (const url of ["http://instance.example/@test/123", "https://other.example/@test/123", "https://instance.example/@test/456", "https://instance.example/@test/123?secret=x", "javascript:alert(1)"]) assert.throws(() => adapter.validateReceipt({ ...valid, url }));
  assert.equal(calls, 0);
});

test("history page exposes attempts and escapes operator notes and unsafe links", async (context) => {
  const f = await unresolved(context);
  await request(f.app, "POST", `/slots/${f.slot.id}/reconcile`, { ...f.body, note: '<script>alert("x")</script>' });
  f.database.prepare("UPDATE publish_attempts SET url = 'javascript:alert(1)' WHERE outcome = 'uncertain'").run();
  const result = await request(f.app, "GET", "/history");
  assert.equal(result.status, 200);
  assert.match(result.body, /OPERATOR_CONFIRMED/u);
  assert.match(result.body, /&lt;script&gt;/u);
  assert.ok(!result.body.includes("<script>"));
  assert.ok(!result.body.includes('href="javascript:'));
  assert.match(result.headers["content-security-policy"], /default-src 'none'/u);
});

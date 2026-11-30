const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { openDatabase } = require("../src/db");
const { createApp } = require("../src/app");
const { createPost, createManualVariant } = require("../src/store");
const { approveVariant } = require("../src/review");
const { scheduleVariant, getSlot } = require("../src/slots");
const { createPublishingService, publishHistory } = require("../src/publishing");
const { MockXPublisher, MockLinkedInPublisher } = require("../src/publishers/mock");
const { MastodonPublisher, mastodonTarget } = require("../src/publishers/mastodon");
const { PublishError } = require("../src/publishers/social-publisher");
const { publisherBinding } = require("../src/publisher-config");
const { request } = require("./helpers/request");
const sample = require("../examples/sample-post.json");

const env = () => ({ REAL_PUBLISH_ENABLED: "true", MASTODON_BASE_URL: "https://instance.example", MASTODON_ACCOUNT_ID: "42", MASTODON_ACCESS_TOKEN: "test-token-never-store", MASTODON_VISIBILITY: "unlisted" });
const response = (body, status = 200, retryAfter = null) => ({ ok: status >= 200 && status < 300, status, json: async () => body, headers: { get: () => retryAfter } });

function setup(context, { binding = { publisher: "mock_x", target: "local" }, factory, text = "Quick take: A reviewed publish. #Build" } = {}) {
  const database = openDatabase(":memory:");
  context.after(() => database.close());
  let time = Date.parse("2030-01-01T00:00:00Z");
  const now = () => time;
  const advance = (ms) => { time += ms; };
  const post = createPost(database, sample);
  const variant = createManualVariant(database, post.id, { profile: "x", text });
  approveVariant(database, variant.id, { revision: 1 });
  const slot = scheduleVariant(database, variant.id, { due_at: new Date(time + 1000).toISOString() }, { bindingFor: () => binding, now }).slot;
  advance(2000);
  const service = createPublishingService({ database, now, ...(factory ? { publisherFactory: (name) => factory(database, name) } : {}) });
  return { database, service, slot, variant, now, advance };
}
const count = (database, table) => database.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get().total;

test("both mock adapters implement durable same-key reuse", async (context) => {
  const database = openDatabase(":memory:");
  context.after(() => database.close());
  for (const Publisher of [MockXPublisher, MockLinkedInPublisher]) {
    const adapter = new Publisher(database);
    const input = { text: "A preview", target: "local", idempotencyKey: randomUUID() };
    const first = await adapter.publish(input);
    const repeated = await new Publisher(database).publish(input);
    assert.deepEqual(repeated, first);
    assert.match(first.url, /^\/mock-posts\//);
  }
  assert.equal(count(database, "mock_posts"), 2);
});

test("mock idempotency rejects changes to a key's payload or adapter", async (context) => {
  const database = openDatabase(":memory:");
  context.after(() => database.close());
  const input = { text: "Original", target: "local", idempotencyKey: "fixed-key" };
  await new MockXPublisher(database).publish(input);
  for (const changed of [{ ...input, text: "Changed" }, { ...input, target: "another" }]) {
    await assert.rejects(new MockXPublisher(database).publish(changed), (error) => error.code === "IDEMPOTENCY_PAYLOAD_MISMATCH");
  }
  await assert.rejects(new MockLinkedInPublisher(database).publish(input));
  assert.equal(count(database, "mock_posts"), 1);
});

test("publish endpoint returns 201 then 200 with one post, receipt, and success", async (context) => {
  const { database, service, slot, variant } = setup(context);
  const app = createApp({ database, publishingService: service });
  const first = await request(app, "POST", `/slots/${slot.id}/publish`);
  const repeated = await request(app, "POST", `/slots/${slot.id}/publish`);
  assert.equal(first.status, 201);
  assert.equal(repeated.status, 200);
  assert.deepEqual(repeated.body, first.body);
  assert.equal(count(database, "mock_posts"), 1);
  assert.equal(count(database, "publish_receipts"), 1);
  assert.equal(getSlot(database, slot.id).state, "published");
  assert.equal(database.prepare("SELECT status FROM variants WHERE id = ?").get(variant.id).status, "published");
  const history = await request(app, "GET", `/publish-history?slot_id=${slot.id}`);
  assert.deepEqual(history.body.attempts.map((attempt) => attempt.outcome), ["success", "reused"]);
});

test("configuration-only adapter swap changes the actual mock destination", async (context) => {
  for (const name of ["mock_x", "mock_linkedin"]) {
    const binding = publisherBinding("x", { PUBLISHER_X: name });
    const { database, service, slot } = setup(context, { binding });
    const published = await service.publishSlot(slot.id);
    assert.equal(published.receipt.publisher, name);
    assert.equal(database.prepare("SELECT publisher FROM mock_posts").get().publisher, name);
  }
});

test("mock preview is HTML with escaped text and an inspectable JSON record", async (context) => {
  const { database, service, slot } = setup(context, { text: "Quick take: <script>alert('x')</script> & notes." });
  const app = createApp({ database, publishingService: service });
  const { receipt } = await service.publishSlot(slot.id);
  const preview = await request(app, "GET", receipt.url);
  assert.equal(preview.status, 200);
  assert.ok(preview.body.includes("&lt;script&gt;"));
  assert.ok(!preview.body.includes("<script>"));
  assert.equal((await request(app, "GET", `${receipt.url}/json`)).body.text, slot.text);
  assert.equal((await request(app, "GET", "/mock-posts/missing")).status, 404);
});

test("future, cancelled, unapproved, and invalid snapshots never reach the adapter", async (context) => {
  let calls = 0;
  const fixture = setup(context, { factory: () => ({ safeRetryWindowMs: Infinity, publish: async () => { calls++; throw new Error("must not send"); } }) });
  fixture.advance(-2000);
  await assert.rejects(fixture.service.publishSlot(fixture.slot.id), (error) => error.details[0].code === "SLOT_NOT_DUE");
  fixture.advance(2000);
  fixture.database.prepare("UPDATE variants SET status = 'draft' WHERE id = ?").run(fixture.variant.id);
  await assert.rejects(fixture.service.publishSlot(fixture.slot.id), (error) => error.details[0].code === "APPROVAL_REQUIRED");
  fixture.database.prepare("UPDATE variants SET status = 'approved', text = 'Wrong tone' WHERE id = ?").run(fixture.variant.id);
  fixture.database.prepare("UPDATE slots SET text = 'Wrong tone' WHERE id = ?").run(fixture.slot.id);
  await assert.rejects(fixture.service.publishSlot(fixture.slot.id), (error) => error.status === 422);
  fixture.database.prepare("UPDATE slots SET state = 'cancelled' WHERE id = ?").run(fixture.slot.id);
  await assert.rejects(fixture.service.publishSlot(fixture.slot.id), (error) => error.details[0].code === "SLOT_CANCELLED");
  assert.equal(calls, 0);
  assert.equal(count(fixture.database, "publish_attempts"), 4);
});

test("overlapping publish requests share a durable claim and only one sends", async (context) => {
  let release;
  let entered;
  let calls = 0;
  const gate = new Promise((resolve) => { release = resolve; });
  const started = new Promise((resolve) => { entered = resolve; });
  const { database, service, slot } = setup(context, { factory: (db) => ({ safeRetryWindowMs: Infinity, publish: async (input) => {
    calls++;
    entered();
    await gate;
    return new MockXPublisher(db).publish(input);
  } }) });
  const first = service.publishSlot(slot.id);
  await started;
  await assert.rejects(service.publishSlot(slot.id), (error) => error.details[0].code === "PUBLISH_IN_PROGRESS");
  release();
  await first;
  assert.equal(calls, 1);
  assert.equal(count(database, "mock_posts"), 1);
  assert.equal(count(database, "publish_receipts"), 1);
});

test("a failure after mock acceptance recovers with one post after service restart", async (context) => {
  const { database, service, slot, now, advance } = setup(context);
  database.exec("CREATE TRIGGER fail_receipt BEFORE INSERT ON publish_receipts BEGIN SELECT RAISE(ABORT, 'simulated receipt failure'); END");
  await assert.rejects(service.publishSlot(slot.id), (error) => error.details[0].code === "RECEIPT_WRITE_UNCERTAIN");
  assert.equal(count(database, "mock_posts"), 1);
  assert.equal(count(database, "publish_receipts"), 0);
  assert.equal(getSlot(database, slot.id).state, "needs_reconciliation");
  database.exec("DROP TRIGGER fail_receipt");
  advance(1001);
  const restarted = createPublishingService({ database, now });
  await restarted.publishSlot(slot.id);
  assert.equal(count(database, "mock_posts"), 1);
  assert.equal(count(database, "publish_receipts"), 1);
  assert.deepEqual(publishHistory(database, slot.id).map((attempt) => attempt.outcome), ["uncertain", "success"]);
});

test("expired claims recover an already accepted mock post without duplicates", async (context) => {
  const { database, service, slot, now } = setup(context);
  const accepted = await new MockXPublisher(database).publish({ text: slot.text, target: slot.target, idempotencyKey: slot.idempotency_key });
  const old = new Date(now() - 60000).toISOString();
  database.prepare("UPDATE slots SET state = 'claimed', lease_owner = 'stopped-worker', lease_expires_at = ?, first_attempt_at = ? WHERE id = ?").run(old, old, slot.id);
  database.prepare("INSERT INTO publish_attempts (id, slot_id, attempt_number, started_at, outcome) VALUES (?, ?, 1, ?, 'started')").run(randomUUID(), slot.id, old);
  const recovered = await service.publishSlot(slot.id);
  assert.equal(recovered.receipt.external_id, accepted.externalId);
  assert.equal(count(database, "mock_posts"), 1);
  assert.deepEqual(publishHistory(database, slot.id).map((attempt) => attempt.outcome), ["interrupted", "success"]);
});

test("saved receipts are reused long after provider retry windows without adapter calls", async (context) => {
  const { database, service, slot, now, advance } = setup(context);
  const first = await service.publishSlot(slot.id);
  advance(365 * 24 * 60 * 60 * 1000);
  const restarted = createPublishingService({ database, now, publisherFactory: () => { throw new Error("must use receipt"); } });
  const repeated = await restarted.publishSlot(slot.id);
  assert.equal(repeated.created, false);
  assert.equal(repeated.receipt.external_id, first.receipt.external_id);
});

test("posts, receipts, and publish history survive a full database reopen", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "social-publish-test-"));
  const filename = path.join(directory, "studio.db");
  const time = Date.parse("2030-01-01T00:00:00Z");
  let database;
  try {
    database = openDatabase(filename);
    const post = createPost(database, sample);
    const variant = createManualVariant(database, post.id, { profile: "x", text: "Quick take: Durable receipts." });
    approveVariant(database, variant.id, { revision: 1 });
    const slot = scheduleVariant(database, variant.id, { due_at: new Date(time + 1000).toISOString() }, { now: () => time, bindingFor: () => ({ publisher: "mock_x", target: "local" }) }).slot;
    const first = await createPublishingService({ database, now: () => time + 2000 }).publishSlot(slot.id);
    database.close();
    database = openDatabase(filename);
    const restarted = createPublishingService({ database, now: () => time + 3000, publisherFactory: () => { throw new Error("must use persisted receipt"); } });
    const repeated = await restarted.publishSlot(slot.id);
    assert.equal(repeated.receipt.external_id, first.receipt.external_id);
    assert.equal(count(database, "mock_posts"), 1);
    assert.equal(count(database, "publish_receipts"), 1);
    assert.deepEqual(publishHistory(database, slot.id).map((attempt) => attempt.outcome), ["success", "reused"]);
  } finally {
    if (database?.isOpen) database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a late worker cannot overwrite a newer lease or create a second mock post", async (context) => {
  const releases = [];
  const entries = [];
  const gates = [0, 1].map((index) => new Promise((resolve) => { releases[index] = resolve; }));
  const entered = [0, 1].map((index) => new Promise((resolve) => { entries[index] = resolve; }));
  let calls = 0;
  const factory = (database) => ({ safeRetryWindowMs: Infinity, publish: async (input) => {
    const index = calls++;
    entries[index]();
    await gates[index];
    return new MockXPublisher(database).publish(input);
  } });
  const { database, service, slot, now, advance } = setup(context, { factory });
  const oldWorker = service.publishSlot(slot.id);
  await entered[0];
  advance(31000);
  const restarted = createPublishingService({ database, now, publisherFactory: () => factory(database) });
  const newWorker = restarted.publishSlot(slot.id);
  await entered[1];
  const newOwner = getSlot(database, slot.id).lease_owner;
  releases[0]();
  await assert.rejects(oldWorker, (error) => error.details[0].code === "LEASE_LOST");
  assert.equal(getSlot(database, slot.id).lease_owner, newOwner);
  assert.equal(getSlot(database, slot.id).state, "claimed");
  releases[1]();
  await newWorker;
  assert.equal(count(database, "mock_posts"), 1);
  assert.equal(count(database, "publish_receipts"), 1);
  assert.deepEqual(publishHistory(database, slot.id).map((attempt) => attempt.outcome), ["interrupted", "success"]);
});

test("retryable responses honor retry time and permanent failures do not resend", async (context) => {
  let calls = 0;
  const { database, service, slot, advance } = setup(context, { factory: (db) => ({ safeRetryWindowMs: Infinity, publish: async (input) => {
    if (++calls === 1) throw new PublishError("RATE_LIMITED", "retryable", 5000);
    return new MockXPublisher(db).publish(input);
  } }) });
  await assert.rejects(service.publishSlot(slot.id), (error) => error.status === 503);
  await assert.rejects(service.publishSlot(slot.id), (error) => error.details[0].code === "RETRY_NOT_DUE");
  advance(5001);
  await service.publishSlot(slot.id);
  assert.equal(calls, 2);
  assert.equal(count(database, "mock_posts"), 1);

  let permanentCalls = 0;
  const permanent = setup(context, { factory: () => ({ safeRetryWindowMs: Infinity, publish: async () => { permanentCalls++; throw new PublishError("REJECTED", "permanent"); } }) });
  await assert.rejects(permanent.service.publishSlot(permanent.slot.id), (error) => error.status === 503);
  await assert.rejects(permanent.service.publishSlot(permanent.slot.id), (error) => error.details[0].code === "PERMANENT_FAILURE");
  assert.equal(permanentCalls, 1);
});

function uncertainRemote() {
  const posts = new Map();
  const keys = [];
  let first = true;
  const fetchImpl = async (url, options) => {
    if (!options.method) return response({ id: "42", acct: "test", url: "https://instance.example/@test" });
    const key = options.headers["Idempotency-Key"];
    keys.push(key);
    if (!posts.has(key)) posts.set(key, { id: String(posts.size + 100), account: { id: "42" }, url: `https://instance.example/@test/${posts.size + 100}` });
    if (first) { first = false; throw new Error("test-token-never-store"); }
    return response(posts.get(key));
  };
  return { posts, keys, fetchImpl };
}

test("Mastodon acceptance followed by timeout retries with the same provider key", async (context) => {
  const environment = env();
  const remote = uncertainRemote();
  const fixture = setup(context, { binding: { publisher: "mastodon", target: mastodonTarget(environment) }, factory: () => new MastodonPublisher({ environment, fetchImpl: remote.fetchImpl }) });
  await assert.rejects(fixture.service.publishSlot(fixture.slot.id), (error) => error.status === 502);
  fixture.advance(1001);
  await fixture.service.publishSlot(fixture.slot.id);
  assert.equal(remote.posts.size, 1);
  assert.deepEqual(remote.keys, [fixture.slot.idempotency_key, fixture.slot.idempotency_key]);
  assert.equal(count(fixture.database, "publish_receipts"), 1);
  assert.ok(!JSON.stringify(publishHistory(fixture.database)).includes(environment.MASTODON_ACCESS_TOKEN));
});

test("expired uncertain real publishes are held instead of blindly reposted", async (context) => {
  const environment = env();
  const remote = uncertainRemote();
  const fixture = setup(context, { binding: { publisher: "mastodon", target: mastodonTarget(environment) }, factory: () => new MastodonPublisher({ environment, fetchImpl: remote.fetchImpl }) });
  await assert.rejects(fixture.service.publishSlot(fixture.slot.id));
  fixture.advance(31 * 60 * 1000);
  await assert.rejects(fixture.service.publishSlot(fixture.slot.id), (error) => error.details[0].code === "RECONCILIATION_REQUIRED");
  assert.equal(remote.keys.length, 1);
  assert.equal(remote.posts.size, 1);
  assert.equal(getSlot(fixture.database, fixture.slot.id).state, "needs_reconciliation");
  assert.equal(count(fixture.database, "publish_receipts"), 0);
});

test("a later rate limit does not erase an earlier uncertain acceptance", async (context) => {
  const environment = env();
  const remote = uncertainRemote();
  let sends = 0;
  const fetchImpl = (url, options) => {
    if (options.method && ++sends === 2) return Promise.resolve(response({}, 429, "1"));
    return remote.fetchImpl(url, options);
  };
  const fixture = setup(context, { binding: { publisher: "mastodon", target: mastodonTarget(environment) }, factory: () => new MastodonPublisher({ environment, fetchImpl }) });
  await assert.rejects(fixture.service.publishSlot(fixture.slot.id), (error) => error.status === 502);
  fixture.advance(1001);
  await assert.rejects(fixture.service.publishSlot(fixture.slot.id), (error) => error.status === 503);
  assert.equal(getSlot(fixture.database, fixture.slot.id).state, "queued");
  fixture.advance(31 * 60 * 1000);
  await assert.rejects(fixture.service.publishSlot(fixture.slot.id), (error) => error.details[0].code === "RECONCILIATION_REQUIRED");
  assert.equal(sends, 2);
  assert.equal(remote.posts.size, 1);
  assert.deepEqual(publishHistory(fixture.database).map((attempt) => attempt.outcome), ["uncertain", "retryable_failure", "blocked"]);
});

test("unknown publishing IDs return 404 and body payloads cannot override approved text", async (context) => {
  const { database, service, slot } = setup(context);
  const app = createApp({ database, publishingService: service });
  assert.equal((await request(app, "POST", "/slots/missing/publish")).status, 404);
  assert.equal((await request(app, "POST", `/slots/${slot.id}/publish`, { text: "Unreviewed text" })).status, 400);
  assert.equal(count(database, "mock_posts"), 0);
});

const test = require("node:test");
const assert = require("node:assert/strict");
const { MastodonPublisher, mastodonTarget } = require("../src/publishers/mastodon");

const environment = () => ({ REAL_PUBLISH_ENABLED: "true", MASTODON_BASE_URL: "https://instance.example", MASTODON_ACCOUNT_ID: "42", MASTODON_ACCESS_TOKEN: "test-only-sensitive-token", MASTODON_VISIBILITY: "unlisted" });
const response = (body, status = 200, retryAfter = null) => ({ ok: status >= 200 && status < 300, status, json: async () => body, headers: { get: () => retryAfter } });
const statusBody = () => ({ id: "123", account: { id: "42" }, url: "https://instance.example/@test/123" });

test("real publishing is disabled unless explicitly enabled", async () => {
  const env = { ...environment(), REAL_PUBLISH_ENABLED: "false" };
  let calls = 0;
  const publisher = new MastodonPublisher({ environment: env, fetchImpl: async () => { calls++; } });
  await assert.rejects(publisher.publish({ text: "Text", idempotencyKey: "key", target: mastodonTarget(env) }), (error) => error.code === "REAL_PUBLISH_DISABLED");
  assert.equal(calls, 0);
});

test("verified Mastodon publish preserves text, frozen visibility, and the idempotency key", async () => {
  const env = environment();
  const target = mastodonTarget(env);
  env.MASTODON_VISIBILITY = "public";
  const calls = [];
  const publisher = new MastodonPublisher({ environment: env, fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return response(options.method ? statusBody() : { id: "42", acct: "test", url: "https://instance.example/@test" });
  } });
  const receipt = await publisher.publish({ text: "Exact approved text 😀", idempotencyKey: "stable-key", target });
  assert.equal(receipt.externalId, "123");
  assert.equal(calls.length, 2);
  assert.ok(calls[0].url.endsWith("/accounts/verify_credentials"));
  assert.equal(calls[1].options.headers["Idempotency-Key"], "stable-key");
  assert.equal(calls[1].options.headers.Authorization, `Bearer ${env.MASTODON_ACCESS_TOKEN}`);
  assert.equal(calls[1].options.redirect, "error");
  const body = new URLSearchParams(calls[1].options.body);
  assert.equal(body.get("status"), "Exact approved text 😀");
  assert.equal(body.get("visibility"), "unlisted");
});

test("wrong account or changed instance cannot receive a scheduled publish", async () => {
  const env = environment();
  const target = mastodonTarget(env);
  let posts = 0;
  const wrongAccount = new MastodonPublisher({ environment: env, fetchImpl: async (url, options) => {
    if (options.method) posts++;
    return response({ id: "999" });
  } });
  await assert.rejects(wrongAccount.publish({ text: "Text", idempotencyKey: "key", target }), (error) => error.code === "MASTODON_ACCOUNT_MISMATCH");
  assert.equal(posts, 0);
  env.MASTODON_BASE_URL = "https://another.example";
  let calls = 0;
  const changed = new MastodonPublisher({ environment: env, fetchImpl: async () => { calls++; } });
  await assert.rejects(changed.publish({ text: "Text", idempotencyKey: "key", target }), (error) => error.code === "MASTODON_TARGET_CHANGED");
  assert.equal(calls, 0);
});

test("verification can retrieve the public account ID before publishing is configured", async () => {
  const env = environment();
  delete env.MASTODON_ACCOUNT_ID;
  env.REAL_PUBLISH_ENABLED = "false";
  const publisher = new MastodonPublisher({ environment: env, fetchImpl: async () => response({ id: "42", acct: "test", url: "https://instance.example/@test", source: { secret: "must not print" } }) });
  assert.deepEqual(await publisher.verifyAccount(), { id: "42", acct: "test", url: "https://instance.example/@test" });
});

test("invalid or non-HTTPS targets are rejected before posting", () => {
  for (const url of ["http://instance.example", "https://user:password@instance.example", "https://instance.example/path", "https://instance.example/?token=secret", "invalid"]) {
    assert.throws(() => mastodonTarget({ ...environment(), MASTODON_BASE_URL: url }));
  }
  assert.throws(() => mastodonTarget({ ...environment(), MASTODON_ACCOUNT_ID: "replace_me" }));
});

test("rate limits are retryable and preserve Retry-After without leaking bodies", async () => {
  const env = environment();
  const publisher = new MastodonPublisher({ environment: env, fetchImpl: async (url, options) => options.method ? response({ error: env.MASTODON_ACCESS_TOKEN }, 429, "7") : response({ id: "42" }) });
  await assert.rejects(publisher.publish({ text: "Text", idempotencyKey: "key", target: mastodonTarget(env) }), (error) => error.code === "MASTODON_RATE_LIMITED" && error.kind === "retryable" && error.retryAfterMs === 7000 && !error.message.includes(env.MASTODON_ACCESS_TOKEN));
});

test("HTTP rejections are permanent; server failures and transport errors stay uncertain", async () => {
  const env = environment();
  for (const httpStatus of [400, 401, 403, 422, 500, 503]) {
    const publisher = new MastodonPublisher({ environment: env, fetchImpl: async (url, options) => options.method ? response({ error: env.MASTODON_ACCESS_TOKEN }, httpStatus) : response({ id: "42" }) });
    await assert.rejects(publisher.publish({ text: "Text", idempotencyKey: "key", target: mastodonTarget(env) }), (error) => error.kind === (httpStatus < 500 ? "permanent" : "uncertain") && !error.message.includes(env.MASTODON_ACCESS_TOKEN));
  }
  const broken = new MastodonPublisher({ environment: env, fetchImpl: async (url, options) => {
    if (options.method) throw new Error(env.MASTODON_ACCESS_TOKEN);
    return response({ id: "42" });
  } });
  await assert.rejects(broken.publish({ text: "Text", idempotencyKey: "key", target: mastodonTarget(env) }), (error) => error.code === "MASTODON_TRANSPORT_UNCERTAIN" && !error.message.includes(env.MASTODON_ACCESS_TOKEN));
});

test("malformed receipts, different owners, and unsafe message URLs remain unconfirmed", async () => {
  const env = environment();
  for (const body of [{ ...statusBody(), account: { id: "999" } }, { ...statusBody(), id: undefined }, { ...statusBody(), url: "https://elsewhere.example/post" }, { ...statusBody(), url: "https://instance.example/@test/123?token=secret" }]) {
    const publisher = new MastodonPublisher({ environment: env, fetchImpl: async (url, options) => response(options.method ? body : { id: "42" }) });
    await assert.rejects(publisher.publish({ text: "Text", idempotencyKey: "key", target: mastodonTarget(env) }), (error) => error.kind === "uncertain");
  }
});

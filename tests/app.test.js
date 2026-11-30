const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { openDatabase } = require("../src/db");
const { createApp } = require("../src/app");
const { createPost, getPost } = require("../src/store");
const { validateVariant } = require("../src/profiles");
const { request } = require("./helpers/request");
const sample = require("../examples/sample-post.json");

function setup(context) {
  const database = openDatabase(":memory:");
  context.after(() => database.close());
  return { database, app: createApp({ database }) };
}
const countVariants = (database) => database.prepare("SELECT COUNT(*) AS count FROM variants").get().count;

test("health and profile discovery return the three configured profiles", async (context) => {
  const { app } = setup(context);
  const health = await request(app, "GET", "/health");
  assert.equal(health.status, 200);
  assert.deepEqual(health.body, { status: "ok" });
  const response = await request(app, "GET", "/profiles");
  assert.deepEqual(Object.keys(response.body.profiles), ["mastodon", "x", "linkedin"]);
});

test("ingestion stores and returns the original Markdown using SQL parameters", async (context) => {
  const { app, database } = setup(context);
  const input = { title: "Author's notes", markdown: "# Notes\n\nOriginal **Markdown** and 'quotes'.\n" };
  const created = await request(app, "POST", "/posts", input);
  assert.equal(created.status, 201);
  const fetched = await request(app, "GET", `/posts/${created.body.id}`);
  assert.equal(fetched.status, 200);
  assert.equal(fetched.body.markdown, input.markdown);
  assert.equal(fetched.body.title, input.title);
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM posts").get().count, 1);
});

test("invalid ingestion and malformed JSON are rejected without storing posts", async (context) => {
  const { app, database } = setup(context);
  for (const body of [{ title: "", markdown: "Text" }, { title: "Title" }, { title: "Title", markdown: " " }, [], { ...sample, extra: true }]) {
    assert.equal((await request(app, "POST", "/posts", body)).status, 400);
  }
  const broken = await request(app, "POST", "/posts", "{broken", { raw: true });
  assert.equal(broken.status, 400);
  assert.equal(broken.body.error, "Invalid JSON request body");
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM posts").get().count, 0);
});

test("a stored post generates three distinct, valid, unapproved drafts", async (context) => {
  const { app } = setup(context);
  const post = (await request(app, "POST", "/posts", sample)).body;
  const response = await request(app, "POST", `/posts/${post.id}/variants`);
  assert.equal(response.status, 201);
  assert.equal(response.body.createdCount, 3);
  assert.equal(new Set(response.body.variants.map((variant) => variant.text)).size, 3);
  for (const variant of response.body.variants) {
    assert.equal(variant.post_id, post.id);
    assert.equal(variant.status, "draft");
    assert.equal(variant.revision, 1);
    assert.equal(variant.approved_revision, null);
    assert.deepEqual(validateVariant(variant.profile, variant.text), []);
    assert.ok(variant.text.includes("Reliable background work"));
  }
});

test("generation cannot substitute request-body source text", async (context) => {
  const { app, database } = setup(context);
  const post = createPost(database, sample);
  const response = await request(app, "POST", `/posts/${post.id}/variants`, { markdown: "Injected source" });
  assert.equal(response.status, 400);
  assert.equal(countVariants(database), 0);
  assert.equal(getPost(database, post.id).markdown, sample.markdown);
});

test("regeneration reuses saved variants and keeps their IDs", async (context) => {
  const { app, database } = setup(context);
  const post = createPost(database, sample);
  const first = await request(app, "POST", `/posts/${post.id}/variants`);
  const second = await request(app, "POST", `/posts/${post.id}/variants`, {});
  assert.equal(second.status, 200);
  assert.equal(second.body.createdCount, 0);
  assert.deepEqual(second.body.variants, first.body.variants);
  assert.equal(countVariants(database), 3);
});

test("bad manual variants name length, hashtag, and tone rules before saving", async (context) => {
  const { app, database } = setup(context);
  const post = createPost(database, sample);
  const cases = [
    ["Quick take: " + "a".repeat(280), "max_length"],
    ["Quick take: A post. #one #two #three", "max_hashtags"],
    ["Wrong tone", "tone_structure"],
    ["Quick take: BUY NOW", "tone_phrase"],
  ];
  for (const [text, rule] of cases) {
    const response = await request(app, "POST", `/posts/${post.id}/variants/manual`, { profile: "x", text });
    assert.equal(response.status, 422);
    assert.ok(response.body.details.some((detail) => detail.profile === "x" && detail.rule === rule));
    assert.equal(countVariants(database), 0);
  }
});

test("a valid manual draft is preserved when missing profiles are generated", async (context) => {
  const { app, database } = setup(context);
  const post = createPost(database, sample);
  const input = { profile: "x", text: "Quick take: A hand-written summary. #Build" };
  const manual = await request(app, "POST", `/posts/${post.id}/variants/manual`, input);
  assert.equal(manual.status, 201);
  assert.equal(manual.body.status, "draft");
  assert.equal((await request(app, "POST", `/posts/${post.id}/variants/manual`, input)).status, 409);
  const generated = await request(app, "POST", `/posts/${post.id}/variants`);
  assert.equal(generated.body.createdCount, 2);
  assert.equal(generated.body.variants.find((variant) => variant.profile === "x").id, manual.body.id);
  assert.equal((await request(app, "GET", `/variants/${manual.body.id}`)).body.text, input.text);
});

test("an invalid generated batch saves no partial review drafts", async (context) => {
  const { app, database } = setup(context);
  const post = createPost(database, { title: "BUY NOW", markdown: "An otherwise ordinary article." });
  const response = await request(app, "POST", `/posts/${post.id}/variants`);
  assert.equal(response.status, 422);
  assert.ok(response.body.details.some((detail) => detail.rule === "tone_phrase"));
  assert.equal(countVariants(database), 0);
});

test("unknown IDs and endpoint paths return JSON 404", async (context) => {
  const { app } = setup(context);
  for (const [method, url] of [["GET", "/posts/missing"], ["POST", "/posts/missing/variants"], ["GET", "/posts/missing/variants"], ["GET", "/variants/missing"], ["GET", "/missing"]]) {
    const response = await request(app, method, url);
    assert.equal(response.status, 404);
    assert.equal(typeof response.body.error, "string");
  }
});

test("stored source survives closing and reopening the database", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "social-studio-test-"));
  let database;
  try {
    const filename = path.join(directory, "studio.db");
    database = openDatabase(filename);
    const post = createPost(database, sample);
    database.close();
    database = openDatabase(filename);
    assert.equal(getPost(database, post.id).markdown, sample.markdown);
  } finally {
    if (database?.isOpen) database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

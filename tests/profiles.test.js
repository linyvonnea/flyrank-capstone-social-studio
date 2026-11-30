const test = require("node:test");
const assert = require("node:assert/strict");
const { PROFILES, characterCount, validateVariant } = require("../src/profiles");
const { generateText } = require("../src/generator");

test("each profile accepts its documented tone structure", () => {
  assert.deepEqual(validateVariant("mastodon", "From the blog: A useful update. #Learning"), []);
  assert.deepEqual(validateVariant("x", "Quick take: Keep a durable record. #Build"), []);
  assert.deepEqual(validateVariant("linkedin", "Key takeaway: Store your work.\nWhy it matters: It survives restarts."), []);
});

test("length limits count Unicode code points, including emoji", () => {
  const prefix = "Quick take: ";
  const atLimit = prefix + "😀".repeat(280 - characterCount(prefix));
  assert.equal(characterCount(atLimit), 280);
  assert.deepEqual(validateVariant("x", atLimit), []);
  assert.ok(validateVariant("x", atLimit + "😀").some((error) => error.rule === "max_length"));
});

test("Unicode hashtags count toward the profile maximum", () => {
  const errors = validateVariant("x", "Quick take: A post. #one #学习 #tatlo");
  assert.ok(errors.some((error) => error.rule === "max_hashtags" && error.profile === "x"));
});

test("missing prefix and missing LinkedIn section name the tone rule", () => {
  assert.ok(validateVariant("mastodon", "An unstructured post").some((error) => error.rule === "tone_structure"));
  assert.ok(validateVariant("linkedin", "Key takeaway: Missing context.").some((error) => error.rule === "tone_structure"));
});

test("banned phrases are case insensitive and excessive punctuation is blocked", () => {
  for (const phrase of ["BUY NOW", "guaranteed results", "Get Rich", "buy\nnow"]) {
    assert.ok(validateVariant("x", `Quick take: ${phrase}`).some((error) => error.rule === "tone_phrase"));
  }
  assert.ok(validateVariant("x", "Quick take: Read this!!!").some((error) => error.rule === "tone_punctuation"));
});

test("blank, non-text, and unknown profiles fail explicitly", () => {
  assert.ok(validateVariant("x", " ").some((error) => error.rule === "non_empty"));
  assert.ok(validateVariant("x", 42).some((error) => error.rule === "text_type"));
  assert.equal(validateVariant("constructor", "anything")[0].rule, "unknown_profile");
  assert.equal(validateVariant(undefined, "anything")[0].rule, "unknown_profile");
});

test("long source content produces distinct variants within all three limits", () => {
  const stored = { title: "A clear title", markdown: "# Heading\n\n" + "Durable work 😀 matters. ".repeat(1000) };
  const texts = Object.keys(PROFILES).map((profile) => {
    const text = generateText(profile, stored);
    assert.deepEqual(validateVariant(profile, text), []);
    assert.ok(characterCount(text) <= PROFILES[profile].maxCharacters);
    assert.ok(!text.includes("# Heading"));
    return text;
  });
  assert.equal(new Set(texts).size, 3);
});

test("Markdown links supply their label and empty prose falls back to the stored title", () => {
  const linked = generateText("x", { title: "Reading", markdown: "Read [the guide](https://example.com) today." });
  assert.ok(linked.includes("Read the guide today."));
  assert.ok(!linked.includes("https://example.com"));
  const empty = generateText("mastodon", { title: "Source title", markdown: "```js\nconst x = 1;\n```" });
  assert.deepEqual(validateVariant("mastodon", empty), []);
  assert.ok(empty.includes("Source title"));
});

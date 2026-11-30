const assert = require("node:assert/strict");
const { createInterface } = require("node:readline/promises");
const { setTimeout: delay } = require("node:timers/promises");
const { mastodonTarget } = require("../src/publishers/mastodon");
const sample = require("../examples/sample-post.json");
const base = `http://127.0.0.1:${Number(process.env.PORT || 3001)}`;
const real = process.argv.includes("--real");

async function call(method, route, body, expected) {
  const response = await fetch(`${base}${route}`, {
    method,
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(30000),
  });
  const result = await response.json();
  assert.ok([expected].flat().includes(response.status), `${method} ${route}: ${response.status} ${JSON.stringify(result)}`);
  Object.defineProperty(result, "checkpointStatus", { value: response.status });
  return result;
}

async function main() {
  let expectedTarget;
  if (real) {
    assert.equal(process.env.REAL_PUBLISH_ENABLED, "true", "Set REAL_PUBLISH_ENABLED=true locally for the explicit real checkpoint");
    expectedTarget = mastodonTarget();
  }
  const post = await call("POST", "/posts", { ...sample, title: "Social Media Studio publishing checkpoint" }, 201);
  const generated = await call("POST", `/posts/${post.id}/variants`, undefined, 201);
  const profiles = real ? ["mastodon"] : ["x", "linkedin"];
  for (const profile of profiles) {
    const variant = generated.variants.find((item) => item.profile === profile);
    if (real) {
      console.log("\nReview this exact Mastodon variant:\n\n" + variant.text);
      console.log("\nDestination: " + expectedTarget);
      const prompt = createInterface({ input: process.stdin, output: process.stdout });
      let answer;
      try { answer = await prompt.question("Type PUBLISH to approve this revision and post it to your own test account: "); }
      finally { prompt.close(); }
      if (answer !== "PUBLISH") { console.log("Stopped. The variant remains a draft."); return; }
    }
    await call("POST", `/variants/${variant.id}/approve`, { revision: variant.revision }, 200);
    const dueAt = new Date(Date.now() + 2000).toISOString();
    const slot = await call("POST", `/variants/${variant.id}/slots`, { due_at: dueAt }, 201);
    const wrongTarget = real ? slot.publisher !== "mastodon" || slot.target !== expectedTarget : !["mock_x", "mock_linkedin"].includes(slot.publisher);
    if (wrongTarget) {
      await call("POST", `/slots/${slot.id}/cancel`, undefined, 200);
      throw new Error("Server binding differs from this checkpoint mode. The slot was cancelled; check .env and restart the server.");
    }
    await delay(Math.max(0, Date.parse(dueAt) - Date.now() + 100));
    const first = await call("POST", `/slots/${slot.id}/publish`, undefined, [200, 201]);
    const repeated = await call("POST", `/slots/${slot.id}/publish`, undefined, 200);
    assert.equal(repeated.external_id, first.external_id);
    const history = await call("GET", `/publish-history?slot_id=${slot.id}`, undefined, 200);
    assert.equal(history.attempts.filter((attempt) => attempt.outcome === "success").length, 1);
    assert.ok(history.attempts.filter((attempt) => attempt.outcome === "reused").length >= 1);
    console.log(`PASS: ${slot.publisher} returned ${first.checkpointStatus} then 200, one success, same external ID.`);
    console.log(`Slot: ${slot.id}`);
    console.log(`Message/preview: ${new URL(first.url, base).href}`);
  }
  console.log(real ? "Real checkpoint passed. Capture the one live message and its URL for EVIDENCE.md." : "Mock checkpoint passed. No real platform was contacted.");
}

main().catch((error) => {
  console.error("Publishing checkpoint failed:", error.message);
  console.error("Inspect GET /publish-history before retrying an uncertain real publish.");
  process.exitCode = 1;
});

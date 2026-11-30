const assert = require("node:assert/strict");
const { createInterface } = require("node:readline/promises");
const { setTimeout: delay } = require("node:timers/promises");
const { mastodonTarget } = require("../src/publishers/mastodon");
const sample = require("../examples/sample-post.json");
const base = `http://127.0.0.1:${Number(process.env.PORT || 3001)}`;
const real = process.argv.includes("--real");

async function call(method, route, body, expected = 200) {
  const response = await fetch(`${base}${route}`, { method,
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(30000),
  });
  const result = await response.json();
  assert.equal(response.status, expected, `${method} ${route}: ${response.status} ${JSON.stringify(result)}`);
  return result;
}

async function main() {
  let target;
  if (real) {
    assert.equal(process.env.REAL_PUBLISH_ENABLED, "true", "Real publishing must be explicitly enabled locally");
    target = mastodonTarget();
  }
  const post = await call("POST", "/posts", { ...sample, title: "Social Media Studio automatic scheduling checkpoint" }, 201);
  const { variants } = await call("POST", `/posts/${post.id}/variants`, undefined, 201);
  const selected = variants.filter((item) => (real ? ["mastodon"] : ["x", "linkedin"]).includes(item.profile));
  if (real) {
    console.log("Review this exact message:\n\n" + selected[0].text);
    console.log("\nDestination: " + target);
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    let answer;
    try { answer = await prompt.question("Type PUBLISH to approve and schedule this on your own test account two minutes from now: "); }
    finally { prompt.close(); }
    if (answer !== "PUBLISH") { console.log("Stopped. The variant remains a draft."); return; }
  }
  const dueAt = new Date(Date.now() + (real ? 120000 : 2000)).toISOString();
  const slots = [];
  for (const variant of selected) {
    await call("POST", `/variants/${variant.id}/approve`, { revision: variant.revision });
    const slot = await call("POST", `/variants/${variant.id}/slots`, { due_at: dueAt }, 201);
    if (real ? slot.publisher !== "mastodon" || slot.target !== target : !["mock_x", "mock_linkedin"].includes(slot.publisher)) {
      await call("POST", `/slots/${slot.id}/cancel`);
      throw new Error("Unexpected server binding; the slot was cancelled. Check .env and restart.");
    }
    slots.push(slot);
  }
  console.log(`Scheduled for ${dueAt}. Waiting for the automatic worker; no publish request has been sent.`);
  for (const slot of slots) {
    let success;
    while (Date.now() < Date.parse(dueAt) + 45000) {
      const { attempts } = await call("GET", `/publish-history?slot_id=${slot.id}`);
      const successes = attempts.filter((attempt) => attempt.outcome === "success");
      if (successes.length) {
        assert.equal(successes.length, 1);
        success = successes[0];
        break;
      }
      await delay(1000);
    }
    assert.ok(success, "No automatic success before timeout; check WORKER_ENABLED and publish history before retrying");
    assert.ok(Date.parse(success.started_at) >= Date.parse(dueAt), "The worker must not publish before due_at");
    const reused = await call("POST", `/slots/${slot.id}/publish`);
    assert.equal(reused.external_id, success.external_id);
    console.log(`PASS: ${slot.publisher} published automatically after due_at; retry returned 200 with the same external ID.`);
    console.log(`Slot: ${slot.id}\nMessage/preview: ${new URL(success.url, base).href}`);
  }
  console.log("Scheduler checkpoint passed. View /history for the calendar and attempts.");
}

main().catch((error) => {
  console.error("Scheduler checkpoint failed:", error.message);
  console.error("Inspect GET /publish-history before creating another real campaign.");
  process.exitCode = 1;
});

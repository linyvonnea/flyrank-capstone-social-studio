const assert = require("node:assert/strict");
const sample = require("../examples/sample-post.json");

// This demo creates its own sample post and never calls a publisher.
const base = `http://127.0.0.1:${Number(process.env.PORT || 3001)}`;

async function call(method, route, body, expectedStatus) {
  const response = await fetch(`${base}${route}`, {
    method,
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10000),
  });
  const result = await response.json();
  assert.equal(response.status, expectedStatus, `${method} ${route}: expected ${expectedStatus}, got ${response.status}: ${JSON.stringify(result)}`);
  return result;
}

async function main() {
  let slotToCancel;
  try {
    const post = await call("POST", "/posts", { ...sample, title: "Review checkpoint: durable work" }, 201);
    const generated = await call("POST", `/posts/${post.id}/variants`, undefined, 201);
    const variant = generated.variants.find((item) => item.profile === "x");
    const route = `/variants/${variant.id}`;
    const due = { due_at: new Date(Date.now() + 60 * 60 * 1000).toISOString() };

    await call("POST", `${route}/slots`, due, 409);
    console.log("PASS: draft scheduling refused with 409");
    const approved = await call("POST", `${route}/approve`, { revision: variant.revision }, 200);
    assert.equal(approved.approved_revision, variant.revision);
    console.log("PASS: explicit review approves the current revision");

    const slot = await call("POST", `${route}/slots`, due, 201);
    slotToCancel = slot.id;
    assert.equal(slot.text, approved.text);
    const repeated = await call("POST", `${route}/slots`, due, 200);
    assert.equal(repeated.id, slot.id);
    console.log("PASS: approved scheduling returns 201; a retry returns 200 with the same slot");

    const edit = { revision: variant.revision, text: "Quick take: Edited checkpoint content. #Build" };
    await call("PATCH", route, edit, 409);
    console.log("PASS: scheduled content cannot be edited");
    await call("POST", `/slots/${slot.id}/cancel`, undefined, 200);
    slotToCancel = undefined;
    const edited = await call("PATCH", route, edit, 200);
    assert.equal(edited.status, "draft");
    assert.equal(edited.revision, variant.revision + 1);
    assert.equal(edited.approved_revision, null);
    console.log("PASS: cancelling unlocks editing; the edit resets approval and increments revision");

    await call("POST", `${route}/approve`, { revision: variant.revision }, 409);
    console.log("PASS: approval of a stale revision is refused with 409");
    await call("POST", `${route}/approve`, { revision: edited.revision }, 200);
    const rejected = await call("POST", `${route}/reject`, { revision: edited.revision }, 200);
    assert.equal(rejected.approved_revision, null);
    await call("POST", `${route}/slots`, due, 409);
    console.log("PASS: rejection clears approval and blocks scheduling");
    console.log(`Checkpoint passed. Demo post: ${post.id}; slot: ${slot.id} (cancelled). No publisher was called.`);
  } finally {
    if (slotToCancel) await call("POST", `/slots/${slotToCancel}/cancel`, undefined, 200);
  }
}

main().catch((error) => {
  console.error("Review checkpoint failed:", error.message);
  console.error("Make sure the server is running with npm start or npm run dev.");
  process.exitCode = 1;
});

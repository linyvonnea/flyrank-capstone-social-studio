const express = require("express");
const { HttpError } = require("./errors");
const { PROFILES } = require("./profiles");
const { createPost, getPost, getVariant, listVariants, generateStoredVariants, createManualVariant } = require("./store");
const { editVariant, approveVariant, rejectVariant } = require("./review");
const { getSlot, listSlots, scheduleVariant, cancelSlot } = require("./slots");
const { publisherBinding } = require("./publisher-config");
const { createPublishingService, publishHistory } = require("./publishing");
const { renderMockPreview } = require("./publishers/preview");
const { renderHistory } = require("./history-view");

function assertBody(body, allowedFields) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "Request body must be a JSON object");
  }
  const unknown = Object.keys(body).filter((field) => !allowedFields.includes(field));
  if (unknown.length) throw new HttpError(400, `Unsupported fields: ${unknown.join(", ")}`);
}

function createApp({ database, publisherFor = publisherBinding, publishingService }) {
  const app = express();
  const publishing = publishingService || createPublishingService({ database, leaseMs: Number(process.env.WORKER_LEASE_MS || 30000) });
  app.use(express.json({ limit: "1mb" }));

  app.get("/health", (req, res) => res.json({ status: "ok" }));
  app.get("/", (req, res) => res.redirect("/history"));
  app.get("/history", (req, res) => res
    .set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'")
    .type("html").send(renderHistory({ slots: listSlots(database), attempts: publishHistory(database), reconciliations: database.prepare("SELECT * FROM reconciliations ORDER BY created_at").all() })));
  app.get("/profiles", (req, res) => res.json({ profiles: PROFILES }));

  app.post("/posts", (req, res) => {
    assertBody(req.body, ["title", "markdown"]);
    res.status(201).json(createPost(database, req.body));
  });
  app.get("/posts/:id", (req, res) => res.json(getPost(database, req.params.id)));

  app.post("/posts/:id/variants", (req, res) => {
    // Generation takes only the path ID; source content comes from SQLite.
    if (req.body !== undefined) assertBody(req.body, []);
    const result = generateStoredVariants(database, req.params.id);
    res.status(result.createdCount ? 201 : 200).json(result);
  });
  app.get("/posts/:id/variants", (req, res) => {
    res.json({ postId: req.params.id, variants: listVariants(database, req.params.id) });
  });

  app.post("/posts/:id/variants/manual", (req, res) => {
    assertBody(req.body, ["profile", "text"]);
    res.status(201).json(createManualVariant(database, req.params.id, req.body));
  });
  app.get("/variants/:id", (req, res) => res.json(getVariant(database, req.params.id)));

  app.patch("/variants/:id", (req, res) => {
    assertBody(req.body, ["revision", "text"]);
    res.json(editVariant(database, req.params.id, req.body));
  });
  app.post("/variants/:id/approve", (req, res) => {
    assertBody(req.body, ["revision"]);
    res.json(approveVariant(database, req.params.id, req.body));
  });
  app.post("/variants/:id/reject", (req, res) => {
    assertBody(req.body, ["revision"]);
    res.json(rejectVariant(database, req.params.id, req.body));
  });

  app.post("/variants/:id/slots", (req, res) => {
    assertBody(req.body, ["due_at"]);
    const result = scheduleVariant(database, req.params.id, req.body, { bindingFor: publisherFor });
    res.status(result.created ? 201 : 200).json(result.slot);
  });
  app.get("/slots", (req, res) => res.json({ slots: listSlots(database) }));
  app.get("/slots/:id", (req, res) => res.json(getSlot(database, req.params.id)));
  app.post("/slots/:id/cancel", (req, res) => {
    if (req.body !== undefined) assertBody(req.body, []);
    res.json(cancelSlot(database, req.params.id));
  });

  app.post("/slots/:id/publish", async (req, res) => {
    if (req.body !== undefined) assertBody(req.body, []);
    const result = await publishing.publishSlot(req.params.id);
    res.status(result.created ? 201 : 200).json(result.receipt);
  });
  app.post("/slots/:id/reconcile", (req, res) => {
    assertBody(req.body, ["external_id", "url", "confirm", "note"]);
    const result = publishing.reconcileSlot(req.params.id, req.body);
    res.status(result.created ? 201 : 200).json(result.receipt);
  });
  app.get("/publish-history", (req, res) => {
    if (req.query.slot_id !== undefined && typeof req.query.slot_id !== "string") throw new HttpError(400, "slot_id must be a string");
    res.json({ attempts: publishHistory(database, req.query.slot_id) });
  });
  function mockPost(id) {
    const post = database.prepare("SELECT * FROM mock_posts WHERE id = ?").get(id);
    if (!post) throw new HttpError(404, "Mock post not found");
    return post;
  }
  app.get("/mock-posts/:id", (req, res) => res.type("html").send(renderMockPreview(mockPost(req.params.id))));
  app.get("/mock-posts/:id/json", (req, res) => res.json(mockPost(req.params.id)));

  app.use((req, res) => res.status(404).json({ error: "Endpoint not found" }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof HttpError) {
      return res.status(error.status).json({ error: error.message, ...(error.details ? { details: error.details } : {}) });
    }
    if (error.type === "entity.parse.failed") return res.status(400).json({ error: "Invalid JSON request body" });
    if (error.type === "entity.too.large") return res.status(413).json({ error: "Request body exceeds 1 MB" });
    console.error("Request failed:", error.code || error.name);
    res.status(500).json({ error: "Internal server error" });
  });
  return app;
}

module.exports = { createApp };

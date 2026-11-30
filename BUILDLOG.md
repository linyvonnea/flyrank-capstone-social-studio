# Build log and AI usage

## 2026-11-30 - Phase 1 design

**AI assistance:** ChatGPT/Codex read the brief, reviewed the existing local project
layout, compared official Mastodon, Telegram, and Discord publishing documentation,
and drafted the design and starter repository documents. No application code was
implemented in this phase.

**Design choices:** Keep the JavaScript lane, use SQLite and templates, ingest
Markdown first, and propose Mastodon as the real publisher with Mock X and Mock
LinkedIn adapters. Mastodon's documented idempotency header is useful for the
remote-acceptance crash case; its retention is bounded, so the design also needs
reconciliation. Actual account setup is deferred to the adapter phase.

**Risk caught during planning:** A local unique key or an in-memory promise does
not make an external publish exactly-once across worker crashes. The plan records
attempts and receipts durably and preserves uncertain outcomes instead of
silently retrying them indefinitely.

**Verification so far:** Official API documentation was inspected. Document and
configuration consistency checks are the only local checks appropriate to this
phase; no runtime or real-message tests have passed yet.

**User-owned steps:** Create the dedicated public GitHub repository and push this
design phase. Later, create/configure the owned test account and capture the real
message screenshot using the provided instructions.

**Subsequent entries:** Record the actual prompt/task, generated changes, test
results, incorrect AI suggestions, and corrections as they occur. Do not invent
failures or mark unexecuted acceptance probes as passed.

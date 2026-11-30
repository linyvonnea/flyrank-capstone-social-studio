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

## 2026-11-30 - Phase 2 ingestion and generation

**AI assistance:** Codex implemented the Express API, SQLite post/variant storage,
three deterministic generation templates, the shared constraint validator, a
repeatable seed script, and 19 tests. The runtime has no dependency on an AI API.
It also updated the README and evidence document with the implemented endpoints
and actual test results.

**Source isolation:** The generation endpoint accepts a stored post ID and no
replacement source fields. A separate manual-variant endpoint makes rule failures
easy to exercise without changing the generator's source of truth. Generated
batches validate before insertion, and a transaction prevents partial drafts.

**Design refinement:** Keep one variant per post/profile. Generation fills missing
profiles and preserves existing ones; manual edits and approval transitions remain
Phase 3 work. These changes are reflected in DESIGN.md.

**Incorrect environment assumption and correction:** The existing npm cache was
not sufficient for installation (`ENOTCACHED`), and registry DNS access also failed
(`ENOTFOUND`). Tests used the already installed Express dependency from the A8
project through a temporary `NODE_PATH` setting. No source file imports that
project. A normal local `npm install` and test rerun are still required; clean
installation is not marked as passed.

**Verification:** All 19 tests passed. Tests use in-memory HTTP streams and isolated
databases, including one temporary file database that is closed and reopened.
Seeding twice left one sample post and three draft variants; the second run
created zero new variants. No adapters, publishing, or review decisions were
implemented or tested in this phase.

## 2026-11-30 - Phase 3 review workflow and scheduling gate

**AI assistance:** Codex implemented revision-aware edits, approval and rejection,
the slots table and partial unique index, approved-payload snapshots, UTC time
validation, schedule deduplication, queued-slot cancellation, configuration-bound
local targets, 18 additional tests, and the live review-checkpoint script.

**Review rules:** Approval is bound to the explicit revision supplied by the
reviewer. Editing clears approval and increments the revision. Scheduled variants
must be cancelled before editing or rejection, and published variants are locked.
Both approval and scheduling revalidate the content rather than relying on an
earlier validation result.

**Reliability details:** Equivalent offset timestamps normalize to one UTC slot.
Only one active slot per variant is permitted by both the service and a database
constraint. Frozen records retain their text and destination across configuration
changes. Cancelled time keys remain reserved so revised content does not reuse an
old idempotency key. These are scheduling safeguards, not proof of exactly-once
remote delivery; adapters and the worker are not implemented in this phase.

**Verification:** The repository now has its own Express installation and lockfile.
The original 19 tests passed with normal `npm test`, followed by all 37 tests after
Phase 3 implementation. SQLite migration/persistence checks use temporary data;
no existing source posts were deleted. The live checkpoint script remains for a
terminal run against the server and is not recorded as executed evidence yet.

**Git history:** This checkout still had the Phase 2 changes uncommitted when Phase
3 began. The existing Phase 2 work was preserved as commit `aa73533` before Phase
3 edits so each phase retains a separate commit. No force-push or history rewrite
was used.

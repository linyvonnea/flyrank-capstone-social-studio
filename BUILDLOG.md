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

## 2026-11-30 - Phase 4 adapters and idempotent publishing

**AI assistance:** Codex implemented the shared publisher contract and registry,
Mastodon adapter, two persistent mock adapters and escaped previews, durable
publish claims/attempts/receipts, the manual due-slot publish endpoint, history
endpoint, account-verification command, and separate mock/real checkpoint modes.
It wrote 25 additional tests and the account setup/evidence instructions. The user
will configure the owned test account locally and review any real message before
the checkpoint publishes it. No token was requested in chat or committed.

**Reliability choices:** Publish claims and completed receipts use short SQLite
transactions; network calls do not hold a database write lock. Lease ownership
prevents an old completion from overwriting a newer claim. Retry payloads retain
the exact approved text, adapter, destination, and stable key. Cached receipts
return without calling a provider. Mock keys persist indefinitely; uncertain
Mastodon attempts are held once the conservative 30-minute replay window ends.
This depends on the provider's bounded idempotency support, rather than claiming
unlimited exactly-once external delivery. Error history records stable codes,
not raw network errors, response bodies, or authorization headers.

**Specification refinement:** A real target includes instance origin, account ID,
and visibility, not only an instance URL. The adapter verifies the token's account
before posting, so changing credentials cannot silently redirect an approved
slot. Configuration-only swaps select registry entries without changing the
review or publishing service. The live checkpoint shows the exact text and
destination and requires explicit human approval.

**Review correction:** A later retryable response originally reset the slot to
queued without retaining the significance of earlier uncertain acceptance.
Codex corrected the replay gate to consult durable uncertain/interrupted attempt
history, and added a regression test: timeout, then rate limit, then expired replay
window. The last call remains held rather than risking another post.

**Verification:** All 62 tests passed with normal `npm test`. They include durable
mock reuse, configuration swaps, concurrent requests, receipt-write failure after
acceptance, expired claims, a full database reopen, and late-lease completions.
Mastodon HTTP is injected in tests, including acceptance followed by timeout and
same-key replay. The mock checkpoint also passed against a real temporary local
HTTP server: two mock posts, two receipts, two successes, and two reused attempts.
The temporary data was removed. No real account was contacted. The automatic worker, actual
mid-batch process restart, and operator reconciliation tools remain Phase 5 work.
The live Mastodon message and screenshot are still required to complete Phase 4.

## 2026-12-01 - Phase 4 live gate

Yvonne configured the owned Mastodon test account locally, verified its public
identity, and ran the real checkpoint after approving the displayed text and
destination. The supplied transcript shows `201` followed by `200` and the same
external message ID. Codex inspected only the saved slot, receipt, and attempt
records: one success and one reuse. It did not read the local token or publish
another message. The live URL is in EVIDENCE.md; the supporting screenshot is
still to be captured by the user. Phase 4's runtime gate is passed. The automatic
worker, scheduling two minutes out, and actual process-kill recovery remain
Phase 5 work.

## 2026-12-01 - Phase 5 scheduling, history, and hardening

**AI assistance:** Codex implemented the database-polling worker, integrated
API/worker startup and standalone worker CLI, bounded batches, graceful shutdown,
retry backoff, escaped HTML history, operator-confirmed receipt reconciliation,
the two-minute real scheduling checkpoint, mock-only recovery harness, thirteen
additional tests, and GitHub Actions test configuration. No AI generation service,
paid API, or background-job dependency was added.

**Crash experiment:** A test-only process wraps the persistent mock adapter and
pauses after the second provider-side post commits, before local receipt commit.
The harness sends SIGKILL and launches a new worker against the same database.
One job was complete, one accepted without its receipt, and one pending. Recovery
finished with three posts, three receipts, exactly three successes, one interrupted
attempt, and no duplicates. The normal test suite advances the recovery clock;
the standalone checkpoint was also executed with the real 30-second lease.

**Review and corrections:** A first HTML test assumed the HTTP helper returned
headers; it did not. The helper was extended for response-header assertions. The
existing health test's whole-helper-result equality then included the new headers
and failed; it was corrected to assert the HTTP status and JSON body explicitly.
The final suite passes. The manual publish checkpoint was also adjusted to accept
a cached first response if the automatic worker wins the race, while still
requiring exactly one successful publish and matching external IDs.

**Reconciliation boundary:** Operators can record an existing message they have
actually inspected. Adapters validate its destination/shape; mocks check the
stored remote post. Mastodon confirmation is explicitly human-attested and is
marked `OPERATOR_CONFIRMED` in history with an audit note. It does not perform
another publish or pretend to independently verify remote content. Expired unknown
outcomes are never automatically declared absent and reposted.

**Verification:** All 75 tests passed. The actual server entrypoint and automatic
worker passed a separate temporary HTTP scheduler checkpoint for both mocks;
the history page and its CSP also passed. Secret/database/dependency paths are
ignored and absent from Git history. Test data/processes were removed. No real
message was published by Codex in this phase. Yvonne's final live two-minute
scheduling checkpoint and screenshot remain pending; CI is configured but has
not yet been observed running on GitHub.

## 2026-12-01 - Final live gate and submission evidence

Yvonne ran the real two-minute scheduling checkpoint and supplied the successful
transcript and live message URL. Codex checked the saved slot, receipt, and
attempts read-only: the job was scheduled approximately two minutes ahead, its
first publish started 840 ms after due_at, and the retry reused the single saved
receipt. One success and one reuse were recorded. No additional real message was
published during inspection.

The supplied PNG shows the local calendar and publish-history tables. Codex
inspected it, preserved its pixels, and renamed it from
`docs/mastodon-live-message.png` to `docs/publish-history.png` so the filename and
caption accurately describe the evidence. It was embedded in README.md and
EVIDENCE.md. No live-page screenshot is claimed.

A temporary `git archive HEAD` source copy was installed with offline npm ci,
using copied npm cache archives rather than the project's node_modules. All 65
lockfile dependencies installed, all 75 tests passed, and the seed command
completed successfully twice. Temporary data/processes/cache were removed. The
GitHub Actions page was unavailable from this runner; CI status is not invented
or used as a substitute for the executed local proof.

The core capstone gates are now complete. README.md links the architecture,
one-command startup after installation/seeding, known limitations, and evidence.
The final documentation/image commit still needs to be pushed before submitting
the dedicated public repository URL through the portal.

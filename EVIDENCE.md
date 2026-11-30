# Acceptance evidence

## Phase 1: design

The design document names the problem, application constraint profiles, publisher
contract, data model, API surface, and explicit non-goals. Configuration examples
contain placeholders only, and ignore rules exclude `.env` and local databases.
The public repository was created and Phase 1 pushed as commit `9ea5131`:
https://github.com/linyvonnea/flyrank-capstone-social-studio.

## Required runtime probes

Phase 2–5 results are recorded below. The live two-minute Mastodon scheduling
checkpoint, receipt reuse, mock process-kill recovery, and fresh-copy installation
all passed on December 1, 2026 (Asia/Manila).

| Requirement / probe | Evidence to capture | Result |
| --- | --- | --- |
| Stored-source ingestion | `ingestion stores and returns the original Markdown using SQL parameters`; `generation cannot substitute request-body source text` | Passed |
| Valid platform variants | `a stored post generates three distinct, valid, unapproved drafts` | Passed for all three profiles |
| Invalid variant blocked | `bad manual variants name length, hashtag, and tone rules before saving`; `an invalid generated batch saves no partial review drafts` | Passed; `422`, named rule, zero invalid rows |
| Review and schedule gate | `draft and rejected variants cannot be scheduled`; `approval records the exact revision and permits a frozen scheduled snapshot` | Passed: `409` for unapproved; `201` for approved |
| Real adapter | Approved, scheduled post appears on the owned bot-permitted target with a live URL | Passed: live URL and user transcript below; persisted receipt independently inspected |
| Adapter seam | `configuration-only adapter swap changes the actual mock destination` | Passed through real mock implementations; Mastodon implementation also exercised live |
| Idempotency | Same variant and slot, repeated and concurrent attempts, one remote/mock post | Passed for persistent mocks, simulated acceptance/timeout, and live same-slot Mastodon receipt reuse |
| Durable recovery | Stop a worker mid-batch and mid-publish; restart; show receipts, attempts, and zero duplicates | Passed: real SIGKILL after mock acceptance, new process, real 30-second lease, three posts/receipts, zero duplicates |
| Visible history | Successful, failed, interrupted, and uncertain attempts remain inspectable | Passed: JSON and escaped HTML, operator notes, and actual temporary HTTP checkpoint |
| Secret hygiene | `.env.example` tracked; `.env` and local data ignored | Ignore checks and Git history path checks passed; tokens were kept local |
| Stranger setup | Clean checkout, seed, and documented one-command startup | Passed: fresh tracked-source copy, isolated offline npm ci, 75 tests, seed twice, plus actual entrypoint/worker HTTP proof |

## Phase 2 executed checks

Date: November 30, 2026. Runtime: Node.js 24.2.0. The npm registry was unavailable
from this runner: offline installation returned `ENOTCACHED`, and the normal
installation returned `ENOTFOUND registry.npmjs.org`. Tests therefore used Express
from the already installed A8 dependency tree through `NODE_PATH`; this is a
test-environment fallback, not an application dependency on the A8 repository.
This fallback was temporary. By the start of Phase 3, the repository had its own
Express installation and lockfile, and a normal `npm test` passed all 19 Phase 2
tests without `NODE_PATH`.

Executed command in the constrained runner:

```bash
NODE_PATH=/Users/yvonnelin/Documents/ChatGPT/flyrank/flyrank-pdf-reports/node_modules npm test
```

Summary from the executed test output:

```text
tests 19
suites 0
pass 19
fail 0
cancelled 0
skipped 0
todo 0
```

The suite includes Unicode length and hashtag boundaries, mandatory tone
structure, banned phrases, malformed JSON, bad ingestion, persisted-source
isolation, non-overwriting regeneration, atomic rejection of a bad generated
batch, and reopening the database after storage. All new variants are drafts
with `approved_revision: null`.

The seed script was also executed twice with the actual runtime command:

```text
$ npm run seed
{ "postId": "sample-post", "variants": 3, "newVariants": 3 }
$ npm run seed
{ "postId": "sample-post", "variants": 3, "newVariants": 0 }
```

A database query after those runs confirmed one post, three variants, and only
the `draft` status. The local server/curl checkpoint in the README is still
pending. No real account, publisher, scheduling, or worker-restart evidence is
claimed in Phase 2.

## Phase 3 executed checks

Date: November 30, 2026. Executed `npm test` using this repository's own installed
dependencies. No external dependency tree or `NODE_PATH` was used.

```text
tests 37
suites 0
pass 37
fail 0
cancelled 0
skipped 0
todo 0
```

Key executed tests and observations:

| Test | Observed result |
| --- | --- |
| `draft and rejected variants cannot be scheduled` | Both return `409`; zero slot rows |
| `approval records the exact revision and permits a frozen scheduled snapshot` | `200` approval; `201` queued snapshot with matching approved text/revision |
| `editing approved text resets approval; stale review decisions are refused` | Edit returns draft revision 2 with null approval; stale review returns `409` |
| `an invalid edit leaves approved content and its revision unchanged` | `422`; prior text, status, approval, and revision preserved |
| `review endpoints require a revision and cannot accept spoofed status fields` | Missing/invalid revisions and protected fields return `400` |
| `queued content is locked until its slot is cancelled` | Edit/reject return `409`; cancellation unlocks editing and preserves old snapshot |
| `equivalent UTC slots reuse one ID, and a different active time is refused` | `201`, then `200` for equivalent timestamps; one slot; other active time returns `409` |
| `simultaneous schedule requests create one active slot` | One `201`, one `200`, matching slot IDs, one database row |
| `invalid, impossible, timezone-free, and past schedule dates are refused` | `400`; no saved slot |
| `approval and scheduling both revalidate stored content` | Invalid stored content returns `422` at both gates |
| `configuration changes do not retarget an existing queued snapshot` | Existing adapter, target, and idempotency key unchanged |
| `adding the slots schema preserves older posts and persists approved schedules` | Existing source retained; approval and queued snapshot survive closing/reopening SQLite |

Tests exercise the real Express handlers with in-memory HTTP streams and isolated
databases. Claimed/published states used in immutability tests are fixtures, not
evidence that a publisher or worker has run. Slot creation and deduplication do
not count as successful external publishing.

`npm run checkpoint:review` is provided for the live local HTTP checkpoint. It
creates a dedicated demo post, checks the review and scheduling gates, cancels
its test slot, and leaves the reviewed variant rejected. Running that command
against the user's server remains a manual step; its live output has not been
claimed as executed here. No screenshot is required for this phase.

## Phase 4 executed checks

Date: November 30, 2026. Runtime: Node.js 24.2.0. Executed `npm test` with this
repository's dependencies:

```text
tests 62
suites 0
pass 62
fail 0
cancelled 0
skipped 0
todo 0
```

| Test | Observed result |
| --- | --- |
| `publish endpoint returns 201 then 200 with one post, receipt, and success` | One stored mock post and receipt; history has one success and one reused attempt |
| `configuration-only adapter swap changes the actual mock destination` | The same content profile routes to either mock via configuration; business logic is unchanged |
| `mock preview is HTML with escaped text and an inspectable JSON record` | Text is escaped in the preview and the record is available as JSON |
| `overlapping publish requests share a durable claim and only one sends` | A concurrent request receives `409`; only one adapter call sends |
| `a failure after mock acceptance recovers with one post after service restart` | Receipt failure leaves an uncertain attempt; the restarted service reuses the provider key and stores one success |
| `expired claims recover an already accepted mock post without duplicates` | Interrupted attempt remains visible; recovery creates one receipt and no second mock post |
| `posts, receipts, and publish history survive a full database reopen` | Closing/reopening on-disk SQLite preserves records; cached success requires no adapter call |
| `a late worker cannot overwrite a newer lease or create a second mock post` | Lease fencing preserves one post and one receipt after overlapping old/new completions |
| `Mastodon acceptance followed by timeout retries with the same provider key` | Injected HTTP simulates acceptance then timeout; retry reuses the key and one simulated provider post |
| `expired uncertain real publishes are held instead of blindly reposted` | After the retry window, `409 RECONCILIATION_REQUIRED`; zero further provider calls |
| `a later rate limit does not erase an earlier uncertain acceptance` | A subsequent `429` does not clear the prior uncertainty; replay after the window remains blocked |
| `verified Mastodon publish preserves text, frozen visibility, and the idempotency key` | Injected HTTP verifies the request payload and headers |

Additional tests cover approval and time gates, mock payload/key conflicts,
indefinite cached receipt reuse, retry delays, permanent failures, changed account
or origin, disabled real publishing, invalid HTTPS targets, and sanitized uncertain
responses. Mastodon automated tests use injected HTTP responses only. The
subsequent user-run live checkpoint is recorded in its own section below.

The `scripts/check-publish.js` mock checkpoint was executed against a temporary
server on an OS-assigned loopback port with an isolated on-disk database. It used
the real Express routes and both persistent mock adapters. Output:

```text
PASS: mock_x returned 201 then 200, one success, same external ID.
PASS: mock_linkedin returned 201 then 200, one success, same external ID.
Mock checkpoint passed. No real platform was contacted.
Persisted counts: {"mockPosts":2,"receipts":2,"successes":2,"reuses":2}
```

The temporary server and database were removed afterward. Reproduce with
`npm run checkpoint:publish` while the local server is running.
`npm run checkpoint:publish -- --real` is the separate, explicitly reviewed real
account checkpoint; Yvonne's successful run is recorded below. The later Phase 5
process-kill proof is separate from these service/database restart tests.

## Phase 4 live Mastodon checkpoint

Date: December 1, 2026, Asia/Manila (the saved receipt is November 30 in UTC).
Yvonne ran `npm run checkpoint:publish -- --real`, reviewed the exact text and
destination, and typed `PUBLISH`. User-provided terminal output:

```text
PASS: mastodon returned 201 then 200, one success, same external ID.
Slot: 582bfcca-f5c1-48bb-a1c8-06aaf0e89de4
Message/preview: https://mastodon.social/@linyvonne59/117706304272592673
Real checkpoint passed. Capture the one live message and its URL for EVIDENCE.md.
```

[Published message](https://mastodon.social/@linyvonne59/117706304272592673).
The configured visibility was `unlisted`. A read-only inspection of the local
database independently confirmed:

```text
slot.state: published
receipt.external_id: 117706304272592673
receipt.created_at: 2026-11-30T16:21:08.260Z
attempt 1: success, external_id 117706304272592673
attempt 2: reused, external_id 117706304272592673
```

No additional message was published during that inspection. This proves a live
publish and saved-receipt reuse. It does not substitute for a worker crash after
remote acceptance but before local receipt storage. The later publish-history
screenshot below includes this campaign and is supporting evidence for its saved
state, not a screenshot of the live Mastodon page itself.

## Phase 5 executed checks

Date: December 1, 2026, Asia/Manila. Runtime: Node.js 24.2.0. Normal `npm test`:

```text
tests 75
suites 0
pass 75
fail 0
cancelled 0
skipped 0
todo 0
```

Additional executed tests include:

- `worker publishes due approved jobs, leaves future jobs alone, and does not resend`
- `bounded batches resume from stored jobs without an in-memory queue`
- `a rate-limited job waits while another due job completes`
- `held uncertain jobs and active leases are not polled repeatedly`
- `overlapping ticks share work and graceful stop does not start the rest of a batch`
- `invalid approved snapshots are parked without starving other jobs`
- `SIGKILL mid-publish and process restart recover one post per slot`
- `operator confirmation records an existing post without publishing again`
- `active claims cannot be reconciled and repeated confirmation creates one success`
- `history page exposes attempts and escapes operator notes and unsafe links`

The unit-suite process test uses a real SIGKILL but advances the restarted
worker's clock by 31 seconds. Separately, `node scripts/check-recovery.js` ran
with real wall-clock expiry and actual separate worker processes. Output:

```text
PASS: killed the worker mid-batch after remote mock acceptance: 2 posts, 1 receipt.
Restarted worker; waiting for the persisted 30-second lease to expire.
PASS: restart completed all 3 slots: 3 posts, 3 receipts, 3 successes, 1 interrupted attempt, 0 duplicates.
PASS: replaying every completed slot reused its receipt without an adapter call.
```

Reproduce with `npm run checkpoint:recovery`. The test adapter persists the
second post before pausing; the parent kills the process at that exact point.
One prior slot is already complete, and another is still pending. Assertions
check three published variants/slots, three provider-side mock posts, three
receipts, exactly three successes, and one interrupted attempt after recovery.
The fixtures permit only mocks. This is not a live Mastodon crash experiment.

The actual `src/server.js` entrypoint was also launched on a temporary loopback
port with an isolated database, the worker enabled, and real publishing disabled.
`scripts/check-scheduler.js` ran over HTTP, without initially sending a publish
request. Observed output:

```text
PASS: mock_linkedin published automatically after due_at; retry returned 200 with the same external ID.
PASS: mock_x published automatically after due_at; retry returned 200 with the same external ID.
Scheduler checkpoint passed. View /history for the calendar and attempts.
PASS: actual API/worker startup, automatic HTTP scheduling, and history page.
```

The HTML history route returned 200, contained both mock results, and sent the
configured Content-Security-Policy. Test servers, workers, and temporary databases
were removed afterward; no test changed the real account or published a message.

Reconciliation tests prove that an explicit operator confirmation stores a
receipt/visible note without another adapter publish, refuses active claims and
invalid destinations, and creates one success under repeated confirmation. The
Mastodon URL check is structural; the observation is a human attestation, not an
independent remote content verification.

`git check-ignore .env data/studio.db node_modules/` matched all three paths.
`git log --all --format=%h -- .env 'data/*' 'node_modules/*'` returned no entries.
These files are absent from tracked history. The CI workflow installs from the
lockfile on Node 24 and runs the suite. GitHub CI status could not be retrieved
from this runner and is not claimed as observed; local fresh-install proof follows.

## Phase 5 live automatic scheduling checkpoint

Date: December 1, 2026, Asia/Manila. Yvonne ran
`npm run checkpoint:scheduler -- --real`, reviewed the exact message/destination,
and approved the campaign. Supplied terminal output:

```text
PASS: mastodon published automatically after due_at; retry returned 200 with the same external ID.
Slot: e735c0e9-216d-4de5-a76d-17d42429f2df
Message/preview: https://mastodon.social/@linyvonne59/117706463295408580
Scheduler checkpoint passed. View /history for the calendar and attempts.
```

[Automatically published message](https://mastodon.social/@linyvonne59/117706463295408580).
Read-only database inspection independently confirmed:

```text
slot.created_at: 2026-11-30T16:59:32.872Z
slot.due_at:     2026-11-30T17:01:32.864Z
attempt 1 start: 2026-11-30T17:01:33.704Z
receipt saved:  2026-11-30T17:01:34.816Z
slot.state: published
receipt count for slot: 1
attempt 1: success, external_id 117706463295408580
attempt 2: reused, external_id 117706463295408580
```

The schedule was approximately two minutes ahead (119,992 ms from row creation),
and the worker started publishing 840 ms after due_at. The checkpoint did not
send a publish request until it observed worker success; its later request
returned the saved receipt. This is a separate campaign from the Phase 4 message,
so two different live message URLs across the two checkpoints are intentional.

Yvonne supplied the following screenshot of the local history page. It shows both
published slots, one success and one reused receipt per slot, and a cancelled mock
slot. It contains no token/settings screen. The file was renamed to accurately
describe its contents; this is history evidence, not a live-message-page image.

![Local calendar and history for the two live Mastodon checkpoints](docs/publish-history.png)

## Fresh-copy installation and seed check

A temporary directory was populated with `git archive HEAD`, with no existing
node_modules, database, or local .env. The lockfile's 65 dependency archives were
copied from the local npm content cache into a separate temporary cache; they
were installed by npm, not copied from an existing node_modules tree.

Executed inside that clean tracked-source copy:

```bash
npm ci --offline --ignore-scripts --no-audit --no-fund
npm test
npm run seed
npm run seed
```

The isolated npm cache was passed through `npm_config_cache`. Output confirmed
65 packages installed, all 75 tests passed, and both seed commands exited with
status 0. The earlier seed proof documents the exact one-post/three-variant row
counts after repeated runs. The temporary source, installation, cache, and data
were removed. This verifies installation without relying on the existing project
dependency tree. Network registry access and the remote GitHub CI execution were
not part of this offline proof.

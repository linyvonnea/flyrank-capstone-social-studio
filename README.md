# Social Media Studio

FlyRank Backend Track capstone: turn one stored Markdown blog post into reviewed,
scheduled social variants through interchangeable publisher adapters.

**Status: core capstone complete.** The API stores Markdown, generates validated
variants, requires review, and automatically publishes due approved slots through
Mock X, Mock LinkedIn, or Mastodon. All 75 tests, the real-time mock crash/restart
checkpoint, and the live two-minute Mastodon scheduler checkpoint pass. A fresh
tracked-source copy also installed from the lockfile and passed all 75 tests.
See [EVIDENCE.md](EVIDENCE.md) for transcripts, timing, receipts, and the limits of
each proof.

## Architecture

SQLite stores the content, review state, calendar, attempts, and receipts. A
polling worker shares the publishing service with the manual publish endpoint.

```mermaid
flowchart TD
  A["Stored Markdown post"] --> B["Generate and validate variants"]
  B --> C["Human review"]
  C --> D["Durable SQLite scheduler"]
  D --> E["SocialPublisher interface"]
  E --> F["Mastodon test account"]
  E --> G["Mock X"]
  E --> H["Mock LinkedIn"]
  D --> I["Attempts and publish history"]
```

## Stack

- JavaScript with Node.js 24 and Express.
- SQLite for source posts, variants, schedules, receipts, and publish attempts.
- Deterministic templates with code-enforced length, tone, and hashtag rules.
- One owned, bot-permitted Mastodon test account and two local mock publishers.
- A worker that polls durable database jobs and resumes after a restart.

The first version accepts pasted Markdown. Source URL fetching is outside its
initial scope. Development defaults to mock publishers; real publishing does
require an approved variant and locally configured test-account credentials.

## Build phases

| Phase | Gate | Progress |
| --- | --- | --- |
| 1. Design | Profiles, publisher contract, data model, API, and non-goal documented | Pushed as `9ea5131` |
| 2. Ingestion and generation | One stored post produces distinct valid variants; a bad variant is blocked | Implemented; all 19 Phase 2 tests pass with local dependencies |
| 3. Review | Unapproved scheduling returns 4xx; approved scheduling succeeds | Implemented; 37 tests passed at Phase 3; live checkpoint command provided |
| 4. Adapters and idempotency | Owned real target receives a message; retry creates one post | Passed: 62 tests, local mock HTTP, and owned Mastodon checkpoint; see EVIDENCE.md |
| 5. Scheduling and hardening | Restart mid-batch, verify history and zero duplicates | Passed: 75 tests, actual SIGKILL/30-second mock recovery, and two-minute live Mastodon scheduling |

## Publish-history evidence

The local calendar records the live campaigns and each successful/reused attempt.
The live message URLs and saved receipt timestamps are in EVIDENCE.md.

![Calendar and publish history showing one successful publish and one reused receipt per live slot](docs/publish-history.png)

## Running the project

Prerequisites: Node.js 24 or newer and npm. From the repository root:

```bash
npm ci
npm run seed
npm start
```

After installation and seeding, the one run command is `npm start`: it starts the
API and worker together. The API listens at `http://localhost:3001`; open
`http://localhost:3001/history` for the calendar, attempts, and message links.
Use `npm run dev` for automatic restarts while editing.
No external account or token is needed for the mock checkpoints.

For separate processes, run `WORKER_ENABLED=false npm start` for the API and
`npm run worker` in another terminal. The explicit standalone worker command
always starts a worker. Both use the same database. The SQL lease also protects
against overlapping workers; there is no in-memory job queue to reconstruct.

`npm run seed` creates `sample-post` and its three draft variants. It preserves
existing data and can be repeated without adding duplicates. Runtime data lives
in ignored `data/studio.db`. Optional local configuration is documented in
[.env.example](.env.example); real secrets belong in an ignored `.env` file.
Publisher bindings are frozen when scheduling. Defaults select `mock_x` and
`mock_linkedin`. Mastodon needs explicit account configuration and
`REAL_PUBLISH_ENABLED=true`; the default is false. Without `.env`,
Node may print that it is continuing without the file; defaults still work.

## Phase 2 walkthrough

Keep the server running and use a second terminal from the repository root.

```bash
curl -i http://localhost:3001/health
curl -s http://localhost:3001/posts/sample-post/variants
```

The sample response contains three distinct variants, all with `status: "draft"`
and `approved_revision: null`. No draft is approved or published automatically.

To ingest a new post, use the included JSON example:

```bash
curl -i -X POST http://localhost:3001/posts \
  -H "Content-Type: application/json" \
  --data-binary @examples/sample-post.json
```

Copy the returned ID and generate from that stored post:

```bash
POST_ID="paste-the-returned-id-here"
curl -i -X POST "http://localhost:3001/posts/$POST_ID/variants"
curl -s "http://localhost:3001/posts/$POST_ID/variants"
```

The first generation returns `201` with `createdCount: 3`. Repeating it returns
`200` with `createdCount: 0` and the existing IDs. Generation fills missing profiles
and preserves existing variants. The endpoint accepts no source text in its body:
all generation reads the saved Markdown and title from SQLite.

## Constraint enforcement

| Profile | Maximum characters | Tone structure | Maximum hashtags |
| --- | ---: | --- | ---: |
| `mastodon` | 280 | Starts with `From the blog:` | 2 |
| `x` | 280 | Starts with `Quick take:` | 2 |
| `linkedin` | 900 | Starts with `Key takeaway:` and contains `Why it matters:` | 3 |

Lengths count Unicode code points, including whitespace, hashtags, and emoji.
Hashtags beginning with `#` and followed by Unicode letters, numbers, or underscores
are counted conservatively, including repetitions. All profiles reject blank text,
three consecutive exclamation marks, and the phrases `guaranteed results`,
`get rich`, and `buy now` regardless of case. These are explicit application rules,
not a semantic assessment of tone or official platform length limits.

Try a bad manual variant with three hashtags:

```bash
curl -i -X POST http://localhost:3001/posts/sample-post/variants/manual \
  -H "Content-Type: application/json" \
  -d '{"profile":"x","text":"Quick take: A sample post. #one #two #three"}'
```

Expected status: `422 Unprocessable Entity`. The response names the rule:

```json
{
  "error": "Variant violates its constraint profile",
  "details": [
    {
      "profile": "x",
      "rule": "max_hashtags",
      "message": "x: max_hashtags allows 2; received 3"
    }
  ]
}
```

The invalid variant is not saved, even when a draft for that profile already
exists. Valid manual creation returns `201`; an already occupied post/profile
returns `409`. Edit existing variants using the revision-aware PATCH endpoint below.

All generated candidates are validated before any are inserted, inside one SQLite
transaction. If a candidate fails, the batch saves no partial new drafts. Template
generation extracts basic Markdown prose, truncates within each length budget,
and adds the profile's structure and hashtags. It does not use an AI service.

## Implemented endpoints

| Endpoint | Result |
| --- | --- |
| `GET /health` | Health response |
| `GET /`, `GET /history` | Root redirects to the HTML calendar/history page, which refreshes every five seconds |
| `GET /profiles` | Profile length, hashtag, and structure settings |
| `POST /posts` | Store `{ "title": "...", "markdown": "..." }`; return `201` |
| `GET /posts/:id` | Retrieve the stored source; unknown ID returns `404` |
| `POST /posts/:id/variants` | Generate missing variants from storage; return `201` or `200` |
| `GET /posts/:id/variants` | List saved variants and their text previews |
| `POST /posts/:id/variants/manual` | Validate and save `{ "profile": "x", "text": "..." }` as a draft |
| `GET /variants/:id` | Retrieve a variant, its text, revision, and review status |
| `PATCH /variants/:id` | Validate an edit; increment revision; reset to draft and clear approval |
| `POST /variants/:id/approve` | Approve the supplied current revision |
| `POST /variants/:id/reject` | Reject the supplied current revision and clear approval |
| `POST /variants/:id/slots` | Save an approved future schedule; duplicate variant/time returns the existing slot |
| `GET /slots`, `GET /slots/:id` | Read the calendar or a saved slot |
| `POST /slots/:id/cancel` | Cancel a queued slot before editing or rejecting its variant |
| `POST /slots/:id/publish` | Publish a due approved snapshot; `201` for a new receipt or `200` for a saved receipt |
| `POST /slots/:id/reconcile` | Record an operator-confirmed existing message for an unresolved slot; does not send a message |
| `GET /publish-history?slot_id=...` | Inspect attempts, outcomes, error codes, and external URLs |
| `GET /mock-posts/:id` | Open an escaped HTML preview of a local mock post |
| `GET /mock-posts/:id/json` | Inspect a mock post's stored fields |

Post titles must contain 1-160 characters and Markdown 1-100,000 characters;
whitespace-only input is rejected. JSON request bodies are limited to 1 MB.

## Phase 3 checkpoint

Start the server with `npm start` or `npm run dev`. In another terminal from this
repository, run:

```bash
npm run checkpoint:review
```

This creates a fresh, dedicated demo post and exercises the HTTP API. It:

1. Tries to schedule a draft and checks for `409`.
2. Approves the exact current revision and schedules it with `201`.
3. Repeats the schedule and verifies `200` with the same slot ID.
4. Checks that a scheduled variant cannot be edited.
5. Cancels the slot, edits the text, and checks that approval is reset.
6. Refuses approval using the stale revision with `409`.
7. Approves the new revision, rejects it, and confirms scheduling is blocked again.

The demo leaves its slot cancelled and its reviewed variant rejected. It does not
approve existing campaign content or call a publisher. Its live HTTP run is a
manual checkpoint; test evidence is recorded in `EVIDENCE.md`.

### Review requests

First read the variant with `GET /variants/:id`. Approval and rejection require
the revision number you reviewed:

```bash
VARIANT_ID="paste-your-variant-id"
curl -i -X POST "http://localhost:3001/variants/$VARIANT_ID/approve" \
  -H "Content-Type: application/json" -d '{"revision":1}'
```

To edit, submit the current revision and new text. The profile cannot be changed:

```bash
curl -i -X PATCH "http://localhost:3001/variants/$VARIANT_ID" \
  -H "Content-Type: application/json" \
  -d '{"revision":1,"text":"Quick take: An edited summary. #Build"}'
```

This sample text is for an X-profile variant; other profiles must still satisfy
their own structure. An edit increments the revision, returns the variant to
`draft`, and sets `approved_revision` to `null`. Invalid edits leave the prior text
and approval unchanged. Stale revisions return `409`; missing or invalid revision
numbers return `400`. Published variants are immutable.

### Schedule records

After approving the current revision, schedule a future time with an explicit
timezone. For example, ten minutes from now:

```bash
DUE_AT=$(node -e 'console.log(new Date(Date.now() + 10 * 60 * 1000).toISOString())')
curl -i -X POST "http://localhost:3001/variants/$VARIANT_ID/slots" \
  -H "Content-Type: application/json" -d "{\"due_at\":\"$DUE_AT\"}"
```

Unapproved or stale approvals return `409`. Invalid, impossible, timezone-free,
or past timestamps return `400`. Times are normalized to UTC, so equivalent
offset timestamps identify the same slot. The initial save returns `201`;
repeating the same variant/time returns `200` and does not enqueue another job.
An existing slot can be retrieved by a retry even after its due time.

Each record freezes the approved revision, profile, exact text, publisher binding,
and target. A SHA-256 key identifies the variant/time pair. Configuration changes
apply to new slots, not existing records. Schedule deduplication is separate from
the publisher's receipt and provider-key handling described below.

Only one active slot per variant is allowed. Cancel a queued slot before editing,
rejecting, or choosing a different time:

```bash
SLOT_ID="paste-your-slot-id"
curl -i -X POST "http://localhost:3001/slots/$SLOT_ID/cancel"
curl -s http://localhost:3001/slots
```

Cancellation is repeatable. Claimed or published slots cannot be cancelled by this
endpoint. Cancelled variant/time keys remain reserved; use a new time after an
edit and fresh approval. SQLite setup adds the slots table/index without deleting
existing posts or variants.

## Phase 4 mock checkpoint

With the server running, use a second terminal from this repository:

```bash
npm run checkpoint:publish
```

This creates a sample campaign and exercises both mock bindings. It approves the
local demo variants, schedules them two seconds out, waits until due, and calls
publish twice for each. Expect one successful attempt and the same external ID.
The calls return `201` then `200` if the endpoint sends first, or `200` twice if
the automatic worker already completed the slot. It prints HTML preview links. The default checkpoint refuses
real destinations and contacts no real platform.

Each adapter implements the same contract:

```javascript
// Returns Promise<{ externalId: string, url: string }>
publisher.publish({ text, idempotencyKey, target });
```

The publishing service selects through a registry. To swap a new X-profile job
to the other local adapter, set `PUBLISHER_X=mock_linkedin` and restart the server.
No review, scheduling, or publishing business logic changes. Existing slots keep
their binding. Adapters also expose a safe retry window; an unspecified window
fails closed for uncertain retries.

## Phase 4 real-account checkpoint

Follow [Mastodon setup](docs/MASTODON_SETUP.md) for an owned test account on a
server that permits bots. Keep real tokens in `.env` only.

```bash
npm run mastodon:verify
```

This read-only command prints the public account ID needed for the destination.
After configuration, restart the server and run:

```bash
npm run checkpoint:publish -- --real
```

The command prints the exact variant and destination, then waits for you to type
`PUBLISH` before approving it. It publishes one Mastodon message and retries the
same slot to verify receipt reuse. Capture that message and URL as described in
the setup guide. The initial live checkpoint passed; its URL, transcript, and
saved database results are recorded in [EVIDENCE.md](EVIDENCE.md).

## Publish reliability and history

A publish first checks for a saved receipt. Otherwise a SQLite transaction checks
the approved revision, validates the snapshot, records an attempt, and claims a
30-second lease. Network calls happen outside the transaction. Completion saves
the receipt and successful attempt and marks the slot/variant published together.
A late lease holder cannot overwrite a newer claim. `WORKER_LEASE_MS` must be at
least 30000. Future, cancelled, or changed/unapproved snapshots cannot publish.

Mocks persist a unique key and reject reuse for different payloads or targets.
Mastodon receives the key in `Idempotency-Key` and the exact approved text. The
adapter verifies the token's account before publishing and refuses redirects.
Instance, account, and visibility are frozen; tokens are not stored in schedules.

History distinguishes `started`, `success`, `reused`, `blocked`,
`retryable_failure`, `permanent_failure`, `uncertain`, and `interrupted`. Rate
limits retain a retry time. Transport/server responses with unresolved outcomes
are uncertain. Errors and history contain standardized codes, not raw provider
bodies, tokens, or request headers. Concurrent requests receive `409` while a
lease is active; completed retries reuse the receipt with `200`.

Mastodon documents key retention of **up to one hour**. The app stops uncertain
retries after 30 minutes from the first attempt and holds `needs_reconciliation`;
it does not silently declare success or resend beyond that window. Provider cache
loss is outside a local database's control. Saved receipts are reusable without
calling the provider again. Inspect the owned account and history before
creating another campaign after an uncertain real response.

Reference: [Mastodon publishing API](https://docs.joinmastodon.org/methods/statuses/#publish).

## Phase 5 scheduler and recovery checkpoints

With the server running, exercise automatic mock publishing:

```bash
npm run checkpoint:scheduler
```

The script approves local demo variants, schedules them two seconds ahead, and
waits for worker history without sending a publish request. Only after automatic
success does it call the publish endpoint to prove saved-receipt reuse.

The real-target acceptance probe schedules a new reviewed message **two minutes**
ahead. It requires the existing Mastodon configuration and a fresh `PUBLISH`
confirmation:

```bash
npm run checkpoint:scheduler -- --real
```

See [Phase 5 checkpoints](docs/PHASE5_CHECKPOINTS.md). Each full checkpoint run
creates a new campaign; rerunning it intentionally creates a new message.

The crash/restart proof needs no server, credentials, or real account:

```bash
npm run checkpoint:recovery
```

It creates a temporary database and test worker, completes one slot, stores the
second mock post, then sends `SIGKILL` before its local receipt commits. A new
worker resumes other jobs and recovers the interrupted claim after the real
30-second lease expires. Expect three posts, three receipts, three successes, one
interrupted attempt, and zero duplicates. The temporary processes/data are removed.
Fault injection lives in a mock-only test fixture, not in a production adapter.

The worker polls every `WORKER_POLL_MS` (default 1000), processes at most
`WORKER_BATCH_SIZE` slots per batch (default 25), and waits for a batch before the
next poll. It retries with exponential backoff capped at 60 seconds, respecting a
longer provider Retry-After. Failures do not stop unrelated due jobs. Graceful
shutdown finishes the current publish and starts no more slots; abrupt shutdown
relies on the durable lease. A stopped process cannot publish while it is down:
overdue jobs resume at startup, subject to approval and safe-retry checks.

## Uncertain-message reconciliation

Open `/history` and inspect the owned account. An unresolved post is never
silently treated as absent. After observing the exact existing message, an
operator can attach its receipt using `POST /slots/:id/reconcile` with
`{ "external_id": "...", "url": "...", "confirm": true, "note": "What I checked" }`.
Only unresolved slots qualify; active claims are refused. The adapter validates
the receipt's destination/shape (mocks also check their stored post), and the
transaction records a single `success` with `OPERATOR_CONFIRMED`, its note, and
the receipt. This is an explicit human attestation; Mastodon content is not
independently verified by a network lookup. It does not call publish. Duplicate
confirmations reuse the receipt, and mismatches are refused. See the checkpoint
guide for the complete curl example.

## Tests

```bash
npm test
```

Tests cover ingestion, source isolation, generation/validation, review transitions,
stale decisions, scheduling gates, UTC normalization, duplicate requests, frozen
snapshots, cancellation, adapters, provider-key reuse, durable receipts, expired
claims, late-worker fencing, persistence, scheduling, reconciliation, and escaped
history HTML. Mastodon tests use injected HTTP responses and do not contact a
live account. HTTP unit tests use in-memory streams. The process-restart test
really sends SIGKILL, then advances the recovery worker's clock past its lease
to keep the suite fast; `checkpoint:recovery` repeats it with real wall-clock
expiry. GitHub Actions runs `npm ci` and `npm test` on pushes and pull requests.
See [EVIDENCE.md](EVIDENCE.md) for the executed results. The current suite uses this
repository's own Express installation; the earlier fallback remains in the build
log as historical context.

## Reliability boundary

A database uniqueness check alone cannot prevent duplicates if a remote platform
accepts a post and the worker crashes before saving the response. The design uses
durable receipts, provider idempotency where available, and an explicit
`needs_reconciliation` state for unresolved outcomes. It does not promise
unlimited exactly-once delivery across external services.

This is a single-user local service bound to `127.0.0.1`, with trusted local
reviewers and no authentication or tenant isolation. It requires the Node
process to be running to publish on time. Source ingestion supports pasted
Markdown, not URL fetching. Tone checks enforce explicit structural rules, not
general semantic judgment. Database backups and remote-provider cache retention
remain operational concerns; a lost provider key cannot be repaired by a local
uniqueness constraint.

## Submission documents

- [DESIGN.md](DESIGN.md): Phase 1 design.
- [EVIDENCE.md](EVIDENCE.md): acceptance probes and their actual results.
- [BUILDLOG.md](BUILDLOG.md): AI usage, decisions, and corrections.

Public repository: [linyvonnea/flyrank-capstone-social-studio](https://github.com/linyvonnea/flyrank-capstone-social-studio).
Each build phase remains visible in the commit history.

Submit the public repository URL through the internship portal. The repository
is the submission; do not upload a ZIP or the codebase to the form.

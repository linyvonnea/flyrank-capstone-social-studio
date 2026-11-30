# Social Media Studio: Phase 1 design

**Problem:** Convert one stored blog post into platform-specific variants, require
human approval, then publish approved content at its scheduled time without
duplicate delivery. **Stack:** Node.js 24, Express, SQLite, deterministic templates,
and a database-backed worker. **Non-goal:** URL fetching, AI generation, images, and
analytics; the first version ingests pasted Markdown.

## Constraint profiles

These are application-defined limits, not claims about each platform's maximum.
Count Unicode code points, including hashtags and whitespace. Validate generation,
manual edits, approval, and the frozen payload before publication.

| Profile | Max characters | Enforced tone structure | Max hashtags |
| --- | ---: | --- | ---: |
| `mastodon` | 280 | Informative; starts with `From the blog:` | 2 |
| `x` | 280 | Concise; starts with `Quick take:` | 2 |
| `linkedin` | 900 | Professional; includes `Key takeaway:` and `Why it matters:` | 3 |

All profiles reject blank text, triple exclamation marks, and the case-insensitive
phrases `guaranteed results`, `get rich`, and `buy now`. Tone enforcement is this
explicit rule set, not a promise to understand arbitrary prose. Errors name the
profile and broken rule; invalid variants are never saved for review.

## Publisher contract

```javascript
// Promise<{ externalId: string, url: string }>
publisher.publish({ text, idempotencyKey, target });
```

Implementations: `MastodonPublisher`, `MockXPublisher`, `MockLinkedInPublisher`.
Mocks persist their content and preview URL with a unique idempotency key. The
registry selects an adapter from configuration. Scheduling freezes adapter,
target, approved revision, and text; configuration changes affect new jobs only.

## Data model

| Table | Main fields and invariant |
| --- | --- |
| `posts` | ID, title, stored Markdown, creation time; generation accepts a post ID and reads this row only |
| `variants` | Post ID, profile, text, revision, approved revision, status: `draft/approved/rejected/published`; unique `(post_id, profile)` |
| `slots` | Variant ID, UTC due time, frozen payload/target/adapter, key, state, lease owner/expiry, retry time; unique `(variant_id, due_at)` |
| `publish_attempts` | Slot ID, attempt number, start/end, outcome, sanitized error, external ID; an interrupted attempt remains observable |
| `publish_receipts` | Unique idempotency key, external ID, message URL, success time; successful slots are never resent |
| `reconciliations` | One operator confirmation per slot, observed external ID/URL, note, and time; does not call publish |
| `mock_posts` | Unique key, target, exact text, preview URL; acts as a durable fake remote platform |

One active slot per variant in the first version. Editing an unscheduled approved
variant increments its revision and returns it to draft. Scheduled content must
be cancelled before editing; published variants remain immutable.

## API surface

| Endpoint | Contract |
| --- | --- |
| `POST /posts`, `GET /posts/:id` | Store/retrieve the source Markdown |
| `POST /posts/:id/variants`, `GET /posts/:id/variants` | Generate validated variants from storage; list previews |
| `POST /posts/:id/variants/manual` | Phase 2 addition: validate a hand-written variant before saving it as a draft |
| `PATCH /variants/:id` | Validate an edit and reset approval |
| `POST /variants/:id/approve`, `POST /variants/:id/reject` | Explicit human review decisions |
| `POST /variants/:id/slots` | Approved revision only; otherwise `409`; duplicate slot returns existing record |
| `GET /slots`, `POST /slots/:id/cancel` | View the durable calendar; cancel before claim |
| `POST /slots/:id/publish` | Claim a due approved snapshot; return `201` for a new receipt or `200` for a saved receipt |
| `POST /slots/:id/reconcile` | Attach an existing operator-observed receipt to an unresolved slot; validate through the adapter |
| `GET /history` | Escaped HTML calendar, attempts, and operator confirmations |
| `GET /publish-history`, `GET /mock-posts/:id` | Attempts, receipts, and local previews |

## Retry and crash rules

- Persist a stable key derived from variant ID and normalized UTC slot time.
- Claim due work atomically in SQLite; persist leases and attempts, and check
  ownership before state changes. Workers resume unfinished batches from disk.
- Complete a successful attempt, receipt, slot, and variant transition together
  in one transaction. Completed receipts short-circuit duplicate attempts.
- Remote acceptance followed by a crash before receipt storage is ambiguous.
  Mastodon's `Idempotency-Key` helps, but its documented retention is only up to
  one hour. Do not claim unlimited exactly-once remote delivery.
- Record uncertain outcomes as `needs_reconciliation`. Recover a remote receipt
  or use a demonstrably safe provider retry; otherwise require reconciliation
  instead of blindly reposting. Other queued slots can continue.

**Phase 1 gate:** This design specifies the problem, profiles, contract, data model,
API surface, and non-goal. Runtime behavior and failure probes are future gates;
their evidence belongs in `EVIDENCE.md` after execution.

**Phase 2 refinement:** Generation creates only missing profiles and does not
overwrite existing drafts. A batch is fully validated before insertion. Manual
creation is a separate endpoint, so generation never takes replacement source
content from a request body.

Reference: [Mastodon status publishing and idempotency header](https://docs.joinmastodon.org/methods/statuses/#publish).

**Phase 3 refinement:** Edits and review decisions require the current `revision`.
An edit resets approval; a scheduled variant must be cancelled before editing or
rejecting. Slot times require explicit timezones and are normalized to UTC. Slots
freeze approved text and local publisher bindings; an equivalent variant/time
request returns the existing record. Cancelled time keys remain reserved to avoid
reusing an idempotency key for changed content. A database partial unique index
permits one active slot per variant. Publisher implementations and worker
execution were deferred to Phase 4/5.

**Phase 4 refinement:** All three publishers implement `SocialPublisher.publish`.
The adapter registry supplies an explicit safe retry window: mocks persist keys
indefinitely, while Mastodon uses a conservative 30-minute window from the first
attempt. Missing retry capabilities fail closed for ambiguous retries. Mastodon
targets freeze the HTTPS instance origin, numeric account ID, and visibility;
tokens remain in the environment and account ownership is verified before posting.

Publishing claims a slot and records an attempt in a short transaction, calls the
adapter outside the transaction, then atomically commits the receipt and published
statuses. Lease ownership fences late completions. Saved receipts bypass the
adapter forever. Expired claims become interrupted attempts; unresolved external
outcomes beyond the retry window remain held for reconciliation. History records
sanitized error codes, never raw provider errors or tokens. A manual due-slot
endpoint exercises this path now; the automatic polling worker, operator
reconciliation tools, and real process-kill probe remain Phase 5 work.

**Phase 5 refinement:** The automatic worker polls due queued slots, expired
claims, and unresolved slots with a scheduled safe retry. Held slots with no
retry time are skipped. Batches are bounded and sequential, failures do not stop
other jobs, and transient failures use backoff while honoring Retry-After. Default
startup runs API and worker together; a standalone worker is also available.
Graceful stop finishes the current publish; SIGKILL recovery uses the stored lease.
The mock-only checkpoint kills an actual process between remote acceptance and
receipt commit, then waits for the real lease to expire after restart.

Reconciliation is explicit operator attestation of an existing message, not a
claim of automatic remote verification. Adapters expose synchronous
`validateReceipt({externalId,url,target,text,idempotencyKey})`; mocks inspect their
stored post, while Mastodon validates the frozen instance and message ID in the
URL. Only unresolved, unchanged approved snapshots can be confirmed. A transaction
records the receipt, note, `OPERATOR_CONFIRMED` success, and published states.
No endpoint assumes an unknown remote message was absent or blindly reposts it.

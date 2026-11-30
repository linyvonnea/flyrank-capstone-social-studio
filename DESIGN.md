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
execution remain Phase 4/5 work.

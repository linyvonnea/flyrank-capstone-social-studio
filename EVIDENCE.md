# Acceptance evidence

## Phase 1: design

The design document names the problem, application constraint profiles, publisher
contract, data model, API surface, and explicit non-goals. Configuration examples
contain placeholders only, and ignore rules exclude `.env` and local databases.
The public repository was created and Phase 1 pushed as commit `9ea5131`:
https://github.com/linyvonnea/flyrank-capstone-social-studio.

## Required runtime probes

Phase 2 results are recorded below. Later-phase probes remain pending; the
presence of design documents does not count as runtime publishing evidence.

| Requirement / probe | Evidence to capture | Result |
| --- | --- | --- |
| Stored-source ingestion | `ingestion stores and returns the original Markdown using SQL parameters`; `generation cannot substitute request-body source text` | Passed |
| Valid platform variants | `a stored post generates three distinct, valid, unapproved drafts` | Passed for all three profiles |
| Invalid variant blocked | `bad manual variants name length, hashtag, and tone rules before saving`; `an invalid generated batch saves no partial review drafts` | Passed; `422`, named rule, zero invalid rows |
| Review and schedule gate | Draft/rejected variant returns 4xx; approved revision can be scheduled | Pending |
| Real adapter | Approved, scheduled post appears on the owned bot-permitted target with a live URL | Pending |
| Adapter seam | Configuration swap routes the same profile through a mock without business-logic changes | Pending |
| Idempotency | Same variant and slot, repeated and concurrent attempts, one remote/mock post | Pending |
| Durable recovery | Stop a worker mid-batch and mid-publish; restart; show receipts, attempts, and zero duplicates | Pending |
| Visible history | Successful, failed, interrupted, and uncertain attempts remain inspectable | Pending |
| Secret hygiene | `.env.example` tracked; `.env` and local data ignored | Phase 1 rules verified; final history scan pending |
| Stranger setup | Clean checkout, seed, and documented one-command startup | Seed passed; clean dependency install and local curl checkpoint pending |

## Phase 2 executed checks

Date: November 30, 2026. Runtime: Node.js 24.2.0. The npm registry was unavailable
from this runner: offline installation returned `ENOTCACHED`, and the normal
installation returned `ENOTFOUND registry.npmjs.org`. Tests therefore used Express
from the already installed A8 dependency tree through `NODE_PATH`; this is a
test-environment fallback, not an application dependency on the A8 repository.
Run `npm install` in this repository, followed by `npm test`, to verify a normal
installation and generate the lockfile locally.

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

## Manual evidence planned for later phases

- A screenshot of a single real published message, showing the test account and
  timestamp; include its URL in the evidence text.
- Publish-history output after the retry/restart checkpoint.
- Account tokens, local `.env` contents, and authorization headers must be absent
  from screenshots and transcripts.

Screenshots are supporting evidence. API responses and executed tests should
provide the primary proof of validation, review gating, and retry behavior.

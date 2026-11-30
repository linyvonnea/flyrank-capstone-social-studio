# Acceptance evidence

## Phase 1: design

The design document names the problem, application constraint profiles, publisher
contract, data model, API surface, and explicit non-goals. Configuration examples
contain placeholders only, and ignore rules exclude `.env` and local databases.
Public-repository creation and the initial push are pending.

## Required runtime probes

No runtime probes have been executed: Phase 1 contains design documents only.
Replace each pending entry with a test name and actual output or a curl transcript
as its implementation phase is completed.

| Requirement / probe | Evidence to capture | Result |
| --- | --- | --- |
| Stored-source ingestion | Ingest Markdown, fetch its ID, generate from that stored record | Pending |
| Valid platform variants | Same stored post produces different valid platform texts | Pending |
| Invalid variant blocked | Length, hashtag, and tone failures name their broken rules before review | Pending |
| Review and schedule gate | Draft/rejected variant returns 4xx; approved revision can be scheduled | Pending |
| Real adapter | Approved, scheduled post appears on the owned bot-permitted target with a live URL | Pending |
| Adapter seam | Configuration swap routes the same profile through a mock without business-logic changes | Pending |
| Idempotency | Same variant and slot, repeated and concurrent attempts, one remote/mock post | Pending |
| Durable recovery | Stop a worker mid-batch and mid-publish; restart; show receipts, attempts, and zero duplicates | Pending |
| Visible history | Successful, failed, interrupted, and uncertain attempts remain inspectable | Pending |
| Secret hygiene | `.env.example` tracked; real secrets and local data absent from Git history | Pending first commit and later scans |
| Stranger setup | Clean checkout, seed, and documented one-command startup | Pending |

## Manual evidence planned for later phases

- A screenshot of a single real published message, showing the test account and
  timestamp; include its URL in the evidence text.
- Publish-history output after the retry/restart checkpoint.
- Account tokens, local `.env` contents, and authorization headers must be absent
  from screenshots and transcripts.

Screenshots are supporting evidence. API responses and executed tests should
provide the primary proof of validation, review gating, and retry behavior.

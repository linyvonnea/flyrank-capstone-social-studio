# Social Media Studio

FlyRank Backend Track capstone: turn one stored Markdown blog post into reviewed,
scheduled social variants through interchangeable publisher adapters.

**Current phase: 1 - design.** The API, generator, adapters, and worker are not
implemented yet. See [DESIGN.md](DESIGN.md) for the first phase's deliverable.

## Planned architecture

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

## Planned stack

- JavaScript with Node.js 24 and Express.
- SQLite for source posts, variants, schedules, receipts, and publish attempts.
- Deterministic templates with code-enforced length, tone, and hashtag rules.
- One owned, bot-permitted Mastodon test account and two local mock publishers.
- A worker that polls durable database jobs and resumes after a restart.

The first version accepts pasted Markdown. Source URL fetching is outside its
initial scope. Development defaults to mock publishers; real publishing will
require an approved variant and locally configured test-account credentials.

## Build phases

| Phase | Gate | Progress |
| --- | --- | --- |
| 1. Design | Profiles, publisher contract, data model, API, and non-goal documented | Design written; public-repo setup pending |
| 2. Ingestion and generation | One stored post produces distinct valid variants; a bad variant is blocked | Pending |
| 3. Review | Unapproved scheduling returns 4xx; approved scheduling succeeds | Pending |
| 4. Adapters and idempotency | Owned real target receives a message; retry creates one post | Pending |
| 5. Scheduling and hardening | Restart mid-batch, verify history and zero duplicates | Pending |

## Running the project

There is no runnable service in Phase 1. Exact setup, seed, and one-command startup
instructions will be added with the implementation. Planned configuration is
documented in [.env.example](.env.example); real secrets belong in an ignored
local `.env` file.

## Reliability boundary

A database uniqueness check alone cannot prevent duplicates if a remote platform
accepts a post and the worker crashes before saving the response. The design uses
durable receipts, provider idempotency where available, and an explicit
`needs_reconciliation` state for unresolved outcomes. It does not promise
unlimited exactly-once delivery across external services.

## Submission documents

- [DESIGN.md](DESIGN.md): Phase 1 design.
- [EVIDENCE.md](EVIDENCE.md): acceptance probes and their actual results.
- [BUILDLOG.md](BUILDLOG.md): AI usage, decisions, and corrections.

Required repository name: `flyrank-capstone-social-studio`. Create it as public
before pushing the first phase and keep each subsequent phase visible in commits.

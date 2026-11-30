# Social Media Studio

FlyRank Backend Track capstone: turn one stored Markdown blog post into reviewed,
scheduled social variants through interchangeable publisher adapters.

**Current phase: 2 - ingestion and generation.** The API stores Markdown and
generates validated draft variants for Mastodon, X style, and LinkedIn style.
Review decisions, scheduling, and publishing are later phases.

## Planned architecture

Phase 2 implements the stored-post and generation/validation stages below.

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
| 1. Design | Profiles, publisher contract, data model, API, and non-goal documented | Pushed as `9ea5131` |
| 2. Ingestion and generation | One stored post produces distinct valid variants; a bad variant is blocked | Implemented; 19 tests passed; local installation/curl checkpoint pending |
| 3. Review | Unapproved scheduling returns 4xx; approved scheduling succeeds | Pending |
| 4. Adapters and idempotency | Owned real target receives a message; retry creates one post | Pending |
| 5. Scheduling and hardening | Restart mid-batch, verify history and zero duplicates | Pending |

## Running the project

Prerequisites: Node.js 24 or newer and npm. From the repository root:

```bash
npm install
npm run seed
npm start
```

After installation and seeding, the run command is `npm start`. The API listens
at `http://localhost:3001`. Use `npm run dev` for automatic restarts while editing.
No external account or token is needed for Phase 2.

`npm run seed` creates `sample-post` and its three draft variants. It preserves
existing data and can be repeated without adding duplicates. Runtime data lives
in ignored `data/studio.db`. Optional local configuration is documented in
[.env.example](.env.example); real secrets belong in an ignored `.env` file.
Publisher and worker variables are reserved for later phases. Without `.env`,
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
returns `409`. Editing existing drafts belongs to Phase 3.

All generated candidates are validated before any are inserted, inside one SQLite
transaction. If a candidate fails, the batch saves no partial new drafts. Template
generation extracts basic Markdown prose, truncates within each length budget,
and adds the profile's structure and hashtags. It does not use an AI service.

## Implemented endpoints

| Endpoint | Result |
| --- | --- |
| `GET /health` | Health response |
| `GET /profiles` | Profile length, hashtag, and structure settings |
| `POST /posts` | Store `{ "title": "...", "markdown": "..." }`; return `201` |
| `GET /posts/:id` | Retrieve the stored source; unknown ID returns `404` |
| `POST /posts/:id/variants` | Generate missing variants from storage; return `201` or `200` |
| `GET /posts/:id/variants` | List saved variants and their text previews |
| `POST /posts/:id/variants/manual` | Validate and save `{ "profile": "x", "text": "..." }` as a draft |
| `GET /variants/:id` | Retrieve one draft and its preview text |

Post titles must contain 1-160 characters and Markdown 1-100,000 characters;
whitespace-only input is rejected. JSON request bodies are limited to 1 MB.

## Tests

```bash
npm test
```

Tests cover API ingestion, stored-source isolation, draft creation, validation,
atomic batch rejection, repeat generation, seed-related store behavior, and
database persistence. The HTTP helper exercises Express and its JSON middleware
through in-memory request/response streams without binding a network port.
See [EVIDENCE.md](EVIDENCE.md) for the executed results and installation limitation.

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

Public repository: [linyvonnea/flyrank-capstone-social-studio](https://github.com/linyvonnea/flyrank-capstone-social-studio).
Each build phase remains visible in the commit history.

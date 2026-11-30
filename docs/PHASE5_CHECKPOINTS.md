# Phase 5 checkpoints

`npm start` and `npm run dev` now start the API and worker together. With the
existing server terminal stopped using Control+C, restart from the repository:

```bash
cd /Users/yvonnelin/Documents/ChatGPT/flyrank/flyrank-capstone-social-studio
npm run dev
```

Expect `Automatic worker enabled; approved due slots will publish.` Defaults
work with the existing `.env`; `WORKER_ENABLED` defaults to true. Keep this
server running. A second copy on port 3001 will produce `EADDRINUSE`.

## Automatic scheduling on the real test account

Your Phase 4 Mastodon configuration remains valid. In a second terminal:

```bash
cd /Users/yvonnelin/Documents/ChatGPT/flyrank/flyrank-capstone-social-studio
npm run checkpoint:scheduler -- --real
```

Read the exact variant and destination, then type `PUBLISH` to approve that
revision and schedule it two minutes ahead. Leave both terminals open.

The checkpoint initially sends no publish request. It waits for the worker's
success record, verifies publishing started at or after due_at, then repeats a
publish request to verify receipt reuse. Expect:

```text
PASS: mastodon published automatically after due_at; retry returned 200 with the same external ID.
Slot: ...
Message/preview: https://your-server.example/@yourname/...
Scheduler checkpoint passed. View /history for the calendar and attempts.
```

Share those PASS lines, the slot ID, and the live message URL for EVIDENCE.md.
Open [the history page](http://localhost:3001/history) to see scheduled slots and
every attempt. It refreshes every five seconds. Keep one screenshot of the live
message showing account, text, and timestamp, saved as
`docs/mastodon-live-message.png`. Do not include settings or tokens in the image.

Each complete checkpoint run creates a new campaign and a new message. If a run
fails, inspect its existing slot and history before creating another campaign.
For a local-only check, `npm run checkpoint:scheduler` uses the two mock profiles
and schedules two seconds ahead. The default script rejects real bindings.

## Crash/restart recovery without a real account

```bash
npm run checkpoint:recovery
```

This isolated command does not load `.env`, does not require a running API, and
permits only mock adapters in its temporary test database. It sends SIGKILL to
its own test worker after the second mock post is committed but before its local
receipt is saved. A new worker finishes the batch and retries the interrupted
slot after the real 30-second lease expires. It takes roughly 32 seconds. Expect:

```text
PASS: killed the worker mid-batch after remote mock acceptance: 2 posts, 1 receipt.
Restarted worker; waiting for the persisted 30-second lease to expire.
PASS: restart completed all 3 slots: 3 posts, 3 receipts, 3 successes, 1 interrupted attempt, 0 duplicates.
PASS: replaying every completed slot reused its receipt without an adapter call.
```

The processes and temporary data are removed afterward. The fast `npm test`
version still performs a real process kill, but advances the new worker's clock
past the lease. The standalone checkpoint waits for wall-clock expiry.

## Confirming an existing message after an uncertain result

A timeout can mean that the remote post exists even though the local receipt was
not stored. The worker retries with the same key inside the permitted window;
outside it, the slot is held with `needs_reconciliation` and no next retry.
Inspect the exact message text, destination/account, and live URL yourself first.

Only to record an existing message you have actually verified, replace the
placeholders in this request:

```bash
curl -i -X POST http://localhost:3001/slots/SLOT_ID/reconcile \
  -H 'Content-Type: application/json' \
  -d '{"external_id":"VERIFIED_EXISTING_ID","url":"https://your-server.example/@yourname/VERIFIED_EXISTING_ID","confirm":true,"note":"I checked the exact approved text and destination on the remote account."}'
```

This does not publish. It stores an operator-attested receipt and a visible
`OPERATOR_CONFIRMED` success plus the note. The Mastodon adapter checks the URL's
instance and message ID, but does not independently fetch/verify the remote text
or account. Your confirmation is the evidence. Mocks additionally verify their
local remote-post record. The API rejects active claims, changed approvals,
invalid receipt destinations, and conflicting existing receipts.

There is no automatic "assume absent and resend" action for expired ambiguous
publishes. If you cannot verify the remote outcome, leave the slot held.

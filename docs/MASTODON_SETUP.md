# Mastodon: owned test-account setup

Use a free Mastodon account that you own on a server whose rules permit bots.
Follow its bot-labeling rules. This project does not need a paid API tier or a
credit card. Never publish to someone else's account or channel.

## 1. Create an application for your account

Sign into your server in its browser interface. Open the server's
`/settings/applications` page, usually under **Preferences → Development**.
Choose **New application** and name it `Social Media Studio`.

Grant these scopes for this implementation:

- `read:accounts`: verify which account the token belongs to.
- `write:statuses`: publish the reviewed status.

Create the application, open its details, and copy **Your access token** into your
local `.env`. Leave the redirect URI at the server's default for a personal test
application. Menu labels may vary by server version.

## 2. Configure only the local file

In Terminal:

```bash
cd /Users/yvonnelin/Documents/ChatGPT/flyrank/flyrank-capstone-social-studio
test -f .env || cp .env.example .env
```

Open `.env` in your editor and set these using your own server and token:

```dotenv
MASTODON_BASE_URL=https://your-server.example
MASTODON_ACCESS_TOKEN=your_token_goes_here_locally
MASTODON_VISIBILITY=unlisted
REAL_PUBLISH_ENABLED=false
```

Use the instance origin only: no profile path, credentials, query, or fragment.
Do not paste the token into chat, the README, EVIDENCE.md, or a screenshot.
`.env` is already ignored; `.env.example` contains placeholders only.

## 3. Verify the account without publishing

```bash
npm run mastodon:verify
```

The command calls the account-verification endpoint, prints the public account
ID, account name, and URL, and does not publish. Put the printed ID in `.env`:

```dotenv
MASTODON_ACCOUNT_ID=your_numeric_account_id
PUBLISHER_MASTODON=mastodon
REAL_PUBLISH_ENABLED=true
```

Keep `PUBLISHER_X=mock_x` and `PUBLISHER_LINKEDIN=mock_linkedin`. Real X and
LinkedIn APIs are not used. Changing the Mastodon token to a different account
will not redirect an existing frozen slot: the adapter verifies the account ID.

## 4. Restart and run the real checkpoint

In the server terminal, stop the old process with Control+C, then run:

```bash
npm run dev
```

In a second terminal from the repository:

```bash
npm run checkpoint:publish -- --real
```

The script creates a dedicated sample post, shows you the exact Mastodon text and
destination, and asks you to type `PUBLISH`. Read them before approving. If you
decline, the variant remains a draft. On approval it schedules the post two
seconds out, waits until due, and calls publish twice for that same slot.

Expect matching external IDs, one successful history record, and one live
message URL. Calls return `201`, then `200`, or `200` twice if the automatic
worker completed the slot first. Repeated calls reuse the saved receipt without
another Mastodon request. Rerunning the entire checkpoint creates a NEW campaign
and intentionally publishes a new message; use the same slot to test retries.

## 5. Capture the required evidence

Open the printed live message URL. Capture one screenshot showing the account,
message text, and timestamp. Show the message itself, not application settings,
tokens, or `.env`. Save it as `docs/mastodon-live-message.png` if you want it in
the public repository.

Add to EVIDENCE.md, or share for the next documentation update:

- The live message URL and slot ID.
- The checkpoint's `PASS` lines and matching external IDs.
- The screenshot path, if saved.

If the result is uncertain, inspect `/publish-history` and the owned account
before starting another campaign. Jobs outside the safe retry window are held
for reconciliation rather than automatically reposted. The automatic due-job
worker and operator confirmation tools are documented in
[Phase 5 checkpoints](PHASE5_CHECKPOINTS.md).

## API references

- [Verify account credentials](https://docs.joinmastodon.org/methods/accounts/#verify_credentials)
- [Publish a status and use an idempotency key](https://docs.joinmastodon.org/methods/statuses/#publish)
- [OAuth scopes](https://docs.joinmastodon.org/api/oauth-scopes/)

const { SocialPublisher, PublishError } = require("./social-publisher");

function mastodonTarget(environment = process.env) {
  let base;
  try { base = new URL(environment.MASTODON_BASE_URL); } catch { throw new PublishError("MASTODON_CONFIG_INVALID", "retryable"); }
  const accountId = environment.MASTODON_ACCOUNT_ID;
  const visibility = environment.MASTODON_VISIBILITY || "unlisted";
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/" || !/^\d+$/u.test(accountId || "") || !["public", "unlisted", "private"].includes(visibility)) {
    throw new PublishError("MASTODON_CONFIG_INVALID", "retryable");
  }
  return JSON.stringify({ baseUrl: base.origin, accountId, visibility });
}

class MastodonPublisher extends SocialPublisher {
  constructor({ environment = process.env, fetchImpl = fetch } = {}) {
    // Mastodon documents up to one hour. Stop uncertain retries earlier locally.
    super("mastodon", 30 * 60 * 1000);
    this.environment = environment;
    this.fetch = fetchImpl;
  }

  validateReceipt({ externalId, url, target }) {
    try {
      const frozen = JSON.parse(target);
      const parsed = new URL(url);
      if (!/^\d+$/u.test(externalId) || parsed.protocol !== "https:" || parsed.origin !== frozen.baseUrl || parsed.username || parsed.password || parsed.search || parsed.hash || !parsed.pathname.endsWith(`/${externalId}`)) throw new Error();
      return { externalId, url: parsed.href };
    } catch { throw new PublishError("RECEIPT_TARGET_INVALID", "permanent"); }
  }

  async verifyAccount() {
    const environment = this.environment;
    let base;
    try { base = new URL(environment.MASTODON_BASE_URL); } catch { throw new PublishError("MASTODON_CONFIG_INVALID", "retryable"); }
    if (base.protocol !== "https:" || base.origin !== base.href.replace(/\/$/u, "") || !environment.MASTODON_ACCESS_TOKEN || environment.MASTODON_ACCESS_TOKEN.startsWith("replace_")) {
      throw new PublishError("MASTODON_CONFIG_INVALID", "retryable");
    }
    try {
      const response = await this.fetch(`${base.origin}/api/v1/accounts/verify_credentials`, {
        headers: { Authorization: `Bearer ${environment.MASTODON_ACCESS_TOKEN}` },
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new PublishError("ACCOUNT_VERIFICATION_FAILED", "retryable");
      const account = await response.json();
      if (!/^\d+$/u.test(account.id || "")) throw new PublishError("ACCOUNT_VERIFICATION_FAILED", "retryable");
      return { id: account.id, acct: account.acct, url: account.url };
    } catch (error) {
      if (error instanceof PublishError) throw error;
      throw new PublishError("ACCOUNT_VERIFICATION_FAILED", "retryable");
    }
  }

  async publish({ text, idempotencyKey, target }) {
    if (this.environment.REAL_PUBLISH_ENABLED !== "true") throw new PublishError("REAL_PUBLISH_DISABLED", "retryable");
    let frozen;
    try { frozen = JSON.parse(target); } catch { throw new PublishError("MASTODON_TARGET_INVALID", "permanent"); }
    const current = JSON.parse(mastodonTarget(this.environment));
    if (frozen.baseUrl !== current.baseUrl || frozen.accountId !== current.accountId || !["public", "unlisted", "private"].includes(frozen.visibility)) {
      throw new PublishError("MASTODON_TARGET_CHANGED", "retryable");
    }
    const account = await this.verifyAccount();
    if (account.id !== frozen.accountId) throw new PublishError("MASTODON_ACCOUNT_MISMATCH", "retryable");

    try {
      const response = await this.fetch(`${frozen.baseUrl}/api/v1/statuses`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.environment.MASTODON_ACCESS_TOKEN}`,
          "Idempotency-Key": idempotencyKey,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ status: text, visibility: frozen.visibility }).toString(),
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) {
        if (response.status === 429) {
          const retryAfter = response.headers?.get("retry-after");
          const seconds = Number(retryAfter);
          const delay = retryAfter && Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
          throw new PublishError("MASTODON_RATE_LIMITED", "retryable", Math.max(1000, Number.isFinite(delay) ? delay : 60000));
        }
        if (response.status >= 400 && response.status < 500) throw new PublishError("MASTODON_REQUEST_REJECTED", "permanent");
        throw new PublishError("MASTODON_RESPONSE_UNCERTAIN");
      }
      const status = await response.json();
      let url;
      try { url = new URL(status.url); } catch { throw new PublishError("MASTODON_RESPONSE_UNCERTAIN"); }
      if (!/^\d+$/u.test(status.id || "") || status.account?.id !== frozen.accountId || url.origin !== frozen.baseUrl || url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
        throw new PublishError("MASTODON_RESPONSE_UNCERTAIN");
      }
      return { externalId: status.id, url: url.href };
    } catch (error) {
      if (error instanceof PublishError) throw error;
      // Never persist raw platform responses, request headers, or exception messages.
      throw new PublishError("MASTODON_TRANSPORT_UNCERTAIN");
    }
  }
}

module.exports = { MastodonPublisher, mastodonTarget };

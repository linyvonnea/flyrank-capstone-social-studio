class PublishError extends Error {
  constructor(code, kind = "uncertain", retryAfterMs = 0) {
    super(code);
    this.code = code;
    this.kind = kind;
    this.retryAfterMs = retryAfterMs;
  }
}

class SocialPublisher {
  constructor(name, safeRetryWindowMs = 0) {
    this.name = name;
    this.safeRetryWindowMs = safeRetryWindowMs;
  }

  // Implementations return Promise<{ externalId, url }> for this exact payload/key.
  async publish({ text, idempotencyKey, target }) {
    throw new PublishError("ADAPTER_NOT_IMPLEMENTED", "permanent");
  }
}

module.exports = { SocialPublisher, PublishError };

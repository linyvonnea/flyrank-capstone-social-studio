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

  // Operator attestation only: validate a supplied receipt's destination/shape.
  // This does not assert that a human's observation of a remote post is true.
  validateReceipt() {
    throw new PublishError("RECONCILIATION_UNSUPPORTED", "permanent");
  }
}

module.exports = { SocialPublisher, PublishError };

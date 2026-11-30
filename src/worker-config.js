function workerConfig(environment = process.env) {
  const enabled = environment.WORKER_ENABLED || "true";
  if (!["true", "false"].includes(enabled)) throw new Error("WORKER_ENABLED must be true or false");
  const pollMs = Number(environment.WORKER_POLL_MS || 1000);
  const leaseMs = Number(environment.WORKER_LEASE_MS || 30000);
  const batchSize = Number(environment.WORKER_BATCH_SIZE || 25);
  if (!Number.isInteger(pollMs) || pollMs < 100) throw new Error("WORKER_POLL_MS must be an integer of at least 100");
  if (!Number.isInteger(leaseMs) || leaseMs < 30000) throw new Error("WORKER_LEASE_MS must be an integer of at least 30000");
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) throw new Error("WORKER_BATCH_SIZE must be an integer from 1 to 100");
  return { enabled: enabled === "true", pollMs, leaseMs, batchSize };
}

module.exports = { workerConfig };

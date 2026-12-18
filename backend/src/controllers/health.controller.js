const DEFAULT_HEALTH_TIMEOUT_MS = 2500;

const timeoutError = (category) => {
  const error = new Error("Database health check deadline exceeded");
  error.code = "HEALTH_TIMEOUT";
  error.healthCategory = category;
  return error;
};

const safeCode = (error) => typeof error?.code === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(error.code)
  ? error.code
  : "UNKNOWN";

const releaseClient = (client, error = null) => {
  try {
    client.release(error || undefined);
  } catch {
    // Keep health diagnostics independent of cleanup failures.
  }
};

const waitUntilDeadline = (promise, deadline, onTimeout, category) => {
  const remainingMs = deadline - Date.now();
  if (remainingMs <= 0) {
    onTimeout();
    return Promise.reject(timeoutError(category));
  }

  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      onTimeout();
      reject(timeoutError(category));
    }, remainingMs);
  });

  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

const unavailable = (res) => res.status(503).json({
  success: false,
  status: "unavailable",
  checks: { application: "ok", database: "unavailable" },
});

const createHealthHandler = (pool, { timeoutMs = DEFAULT_HEALTH_TIMEOUT_MS, logger = console.error } = {}) => {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
    throw new TypeError("Health-check timeout must be a positive integer in milliseconds.");
  }

  // node-postgres does not expose cancellation for a queued pool.connect(). Keep at
  // most one health acquisition pending and release any client that arrives late.
  let acquisitionPending = false;

  return async (req, res) => {
    const startedAt = Date.now();
    const deadline = startedAt + timeoutMs;
    let client = null;
    let clientReleased = false;
    let stage = "pool_acquisition_failed";

    const destroyClient = () => {
      if (!client || clientReleased) return;
      clientReleased = true;
      const error = new Error("Health check query exceeded its deadline");
      error.code = "HEALTH_TIMEOUT";
      releaseClient(client, error);
      client = null;
    };

    try {
      const maxPoolClients = pool.options?.max;
      const poolSaturated = pool.waitingCount > 0
        || (Number.isSafeInteger(maxPoolClients)
          && pool.totalCount >= maxPoolClients
          && pool.idleCount === 0);
      if (poolSaturated) {
        const saturatedError = new Error("PostgreSQL pool has no available client");
        saturatedError.code = "POOL_SATURATED";
        saturatedError.healthCategory = "pool_saturated";
        throw saturatedError;
      }

      if (acquisitionPending) {
        const busyError = new Error("A previous health-check pool acquisition is still pending");
        busyError.code = "POOL_ACQUISITION_PENDING";
        busyError.healthCategory = "pool_acquisition_pending";
        throw busyError;
      }

      acquisitionPending = true;
      let acquisitionTimedOut = false;
      const acquisition = Promise.resolve()
        .then(() => pool.connect())
        .then((acquiredClient) => {
          acquisitionPending = false;
          if (acquisitionTimedOut || Date.now() >= deadline) {
            releaseClient(acquiredClient);
            throw timeoutError("pool_acquisition_timeout");
          }
          return acquiredClient;
        }, (error) => {
          acquisitionPending = false;
          throw error;
        });

      client = await waitUntilDeadline(
        acquisition,
        deadline,
        () => { acquisitionTimedOut = true; },
        "pool_acquisition_timeout"
      );

      stage = "database_query_failed";
      const query = Promise.resolve()
        .then(() => client.query("SELECT 1"))
        .then((result) => {
          if (Date.now() >= deadline) {
            destroyClient();
            throw timeoutError("database_query_timeout");
          }
          return result;
        });

      await waitUntilDeadline(query, deadline, destroyClient, "database_query_timeout");
      releaseClient(client);
      clientReleased = true;
      client = null;

      return res.status(200).json({
        success: true,
        status: "ok",
        checks: { application: "ok", database: "ok" },
      });
    } catch (error) {
      const category = typeof error?.healthCategory === "string" ? error.healthCategory : stage;
      logger("[health] database readiness check failed", {
        category,
        code: safeCode(error),
        durationMs: Math.max(0, Date.now() - startedAt),
      });
      return unavailable(res);
    } finally {
      if (client && !clientReleased) releaseClient(client);
    }
  };
};

module.exports = createHealthHandler;
module.exports.DEFAULT_HEALTH_TIMEOUT_MS = DEFAULT_HEALTH_TIMEOUT_MS;

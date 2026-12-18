const crypto = require("node:crypto");

const createRateLimiter = ({ windowMs, max, key = (req) => req.ip || "unknown" }) => {
  const buckets = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const bucketKey = key(req);
    let bucket = buckets.get(bucketKey);
    if (!bucket && buckets.size >= 10000) {
      for (const [candidate, value] of buckets) if (value.resetAt <= now) buckets.delete(candidate);
      if (buckets.size >= 10000) {
        res.set("Retry-After", "60");
        return res.status(429).json({ success: false, message: "Too many password recovery requests. Please wait before trying again." });
      }
    }
    if (!bucket || bucket.resetAt <= now) bucket = { count: 0, resetAt: now + windowMs };
    bucket.count += 1;
    buckets.set(bucketKey, bucket);
    if (bucket.count > max) {
      res.set("Retry-After", String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))));
      return res.status(429).json({ success: false, message: "Too many password recovery requests. Please wait before trying again." });
    }
    return next();
  };
};

const forgotPasswordIpLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10 });
const forgotPasswordEmailLimit = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 3,
  key: (req) => crypto.createHash("sha256").update(req.body.email).digest("hex"),
});
const resetPasswordIpLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10 });

module.exports = { createRateLimiter, forgotPasswordIpLimit, forgotPasswordEmailLimit, resetPasswordIpLimit };

"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createRateLimiter } = require("../src/middleware/passwordResetRateLimit.middleware");

const invoke = (limiter, ip = "127.0.0.1") => {
  const res = { headers: {}, set(key, value) { this.headers[key] = value; }, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  let passed = false;
  limiter({ ip }, res, () => { passed = true; });
  return { res, passed };
};

test("limits requests by key with a generic 429 and Retry-After", () => {
  const limiter = createRateLimiter({ windowMs: 60000, max: 1 });
  assert.equal(invoke(limiter).passed, true);
  const blocked = invoke(limiter);
  assert.equal(blocked.passed, false);
  assert.equal(blocked.res.code, 429);
  assert.match(blocked.res.headers["Retry-After"], /^\d+$/);
  assert.match(blocked.res.body.message, /Too many password recovery requests/);
});

test("isolates rate-limit buckets by client key", () => {
  const limiter = createRateLimiter({ windowMs: 60000, max: 1 });
  assert.equal(invoke(limiter, "one").passed, true);
  assert.equal(invoke(limiter, "two").passed, true);
  assert.equal(invoke(limiter, "one").res.code, 429);
});

test("starts a fresh bucket after the configured window expires", async () => {
  const limiter = createRateLimiter({ windowMs: 10, max: 1 });
  assert.equal(invoke(limiter).passed, true);
  assert.equal(invoke(limiter).res.code, 429);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(invoke(limiter).passed, true);
});

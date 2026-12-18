const test = require("node:test");
const assert = require("node:assert/strict");

const createHealthHandler = require("../src/controllers/health.controller");

const createResponse = () => ({
  statusCode: null,
  body: null,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
});

const unavailableBody = {
  success: false,
  status: "unavailable",
  checks: { application: "ok", database: "unavailable" },
};

test("health endpoint reports application and database readiness when SELECT 1 succeeds", async () => {
  let query;
  let released = false;
  const handler = createHealthHandler({
    async connect() {
      return {
        async query(sql) { query = sql; return { rows: [{ result: 1 }] }; },
        release(error) { assert.equal(error, undefined); released = true; },
      };
    },
  });
  const response = createResponse();

  await handler({}, response);

  assert.equal(query, "SELECT 1");
  assert.equal(released, true);
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body, {
    success: true,
    status: "ok",
    checks: { application: "ok", database: "ok" },
  });
});

test("query failures return sanitized 503 and log only safe diagnostic fields", async () => {
  const diagnostics = [];
  const handler = createHealthHandler({
    async connect() {
      return {
        async query() {
          const error = new Error("private host and credential details");
          error.code = "ECONNRESET";
          throw error;
        },
        release() {},
      };
    },
  }, { logger: (...args) => diagnostics.push(args) });
  const response = createResponse();

  await handler({}, response);

  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.body, unavailableBody);
  assert.equal(JSON.stringify(response.body).includes("private"), false);
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0][0], "[health] database readiness check failed");
  assert.deepEqual(Object.keys(diagnostics[0][1]).sort(), ["category", "code", "durationMs"]);
  assert.equal(diagnostics[0][1].code, "ECONNRESET");
  assert.equal(JSON.stringify(diagnostics).includes("private host"), false);
});

test("pool acquisition that stalls returns 503 by the deadline and releases a late client", async () => {
  let resolveConnection;
  let released = false;
  let queryCalled = false;
  const handler = createHealthHandler({
    connect: () => new Promise((resolve) => { resolveConnection = resolve; }),
  }, { timeoutMs: 25, logger() {} });
  const response = createResponse();
  const startedAt = Date.now();
  const pendingResponse = handler({}, response);
  await new Promise((resolve) => setImmediate(resolve));
  await pendingResponse;

  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.body, unavailableBody);
  assert.ok(Date.now() - startedAt < 250);

  resolveConnection({
    async query() { queryCalled = true; },
    release() { released = true; },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(released, true);
  assert.equal(queryCalled, false);
});

test("a stalled query destroys its checked-out connection and returns 503 by the deadline", async () => {
  let releaseError;
  const handler = createHealthHandler({
    async connect() {
      return {
        query: () => new Promise(() => {}),
        release(error) { releaseError = error; },
      };
    },
  }, { timeoutMs: 25, logger() {} });
  const response = createResponse();
  const startedAt = Date.now();

  await handler({}, response);

  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.body, unavailableBody);
  assert.ok(Date.now() - startedAt < 250);
  assert.equal(releaseError?.code, "HEALTH_TIMEOUT");
});

test("only one pool acquisition can remain pending after a health timeout", async () => {
  let connectCalls = 0;
  const handler = createHealthHandler({
    connect() { connectCalls += 1; return new Promise(() => {}); },
  }, { timeoutMs: 20, logger() {} });

  const first = createResponse();
  await handler({}, first);
  const second = createResponse();
  await handler({}, second);

  assert.equal(first.statusCode, 503);
  assert.equal(second.statusCode, 503);
  assert.equal(connectCalls, 1);
});

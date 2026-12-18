const test = require("node:test");
const assert = require("node:assert/strict");

const createHealthHandler = require("../src/controllers/health.controller");

const createResponse = () => ({
  statusCode: null,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

test("health endpoint reports application and database readiness", async () => {
  let query;
  const handler = createHealthHandler({
    async query(sql) {
      query = sql;
      return { rows: [{ result: 1 }] };
    },
  });
  const response = createResponse();

  await handler({}, response);

  assert.equal(query, "SELECT 1");
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body, {
    success: true,
    status: "ok",
    checks: { application: "ok", database: "ok" },
  });
});

test("health endpoint reports database unavailability without leaking details", async () => {
  const handler = createHealthHandler({
    async query() {
      throw new Error("private database error detail");
    },
  });
  const response = createResponse();

  await handler({}, response);

  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.body, {
    success: false,
    status: "unavailable",
    checks: { application: "ok", database: "unavailable" },
  });
  assert.equal(JSON.stringify(response.body).includes("private database"), false);
});

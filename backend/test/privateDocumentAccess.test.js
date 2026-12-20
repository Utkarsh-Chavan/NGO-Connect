const { test, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { PassThrough, Readable } = require("node:stream");

const storage = require("../src/services/privateDocumentStorage.service");
const verificationService = require("../src/services/ngoVerification.service");
const repository = require("../src/repositories/ngoVerification.repository");
const pool = require("../src/config/database");
const controller = require("../src/controllers/ngoVerification.controller");
const ngoRoutes = require("../src/routes/ngo.routes");
const authenticate = require("../src/middleware/auth.middleware");
const authorize = require("../src/middleware/role.middleware");

const doc = {
  document_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  storage_provider: "SUPABASE_PRIVATE_STORAGE",
  storage_key: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.pdf",
  original_filename: "certificate.pdf",
  content_type: "application/pdf",
  size_bytes: 15,
};

afterEach(() => storage.setStorageAdapter(null));

test("owner document repository query scopes by authenticated user identity", async () => {
  const originalQuery = pool.query;
  let queryText;
  let queryValues;
  pool.query = async (text, values) => {
    queryText = text;
    queryValues = values;
    return { rows: [doc] };
  };
  try {
    assert.equal(await repository.findVerificationDocumentForUser("auth-user-id", doc.document_id), doc);
    assert.match(queryText, /WHERE g\.user_id = \$1 AND d\.document_id = \$2/);
    assert.deepEqual(queryValues, ["auth-user-id", doc.document_id]);
  } finally { pool.query = originalQuery; }
});

test("owner lookup only opens documents returned for the authenticated user's NGO", async () => {
  const originalFind = repository.findVerificationDocumentForUser;
  const opened = [];
  storage.setStorageAdapter({
    provider: "SUPABASE_PRIVATE_STORAGE",
    async put() {},
    async delete() {},
    async open(key) { opened.push(key); return { stream: Readable.from(["private bytes"]), size: 13 }; },
  });
  repository.findVerificationDocumentForUser = async (userId, documentId) => {
    assert.equal(userId, "authenticated-user");
    assert.equal(documentId, doc.document_id);
    return doc;
  };
  try {
    const result = await verificationService.getDocumentForNgo("authenticated-user", doc.document_id);
    assert.equal(result.size, 13);
    assert.deepEqual(opened, [doc.storage_key]);
  } finally { repository.findVerificationDocumentForUser = originalFind; }
});

test("owner receives indistinguishable not-found for another NGO document without storage access", async () => {
  const originalFind = repository.findVerificationDocumentForUser;
  let opened = false;
  storage.setStorageAdapter({
    provider: "SUPABASE_PRIVATE_STORAGE",
    async put() {},
    async delete() {},
    async open() { opened = true; throw new Error("must not open"); },
  });
  repository.findVerificationDocumentForUser = async () => null;
  try {
    await assert.rejects(verificationService.getDocumentForNgo("other-user", doc.document_id), (error) => error.statusCode === 404);
    assert.equal(opened, false);
  } finally { repository.findVerificationDocumentForUser = originalFind; }
});

const streamControllerResponse = async (handler, req) => {
  const response = new PassThrough();
  response.statusCode = null;
  response.headers = {};
  response.status = function (code) { this.statusCode = code; return this; };
  response.set = function (headers) { Object.assign(this.headers, headers); return this; };
  const chunks = [];
  response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
  let nextError;
  await handler(req, response, (error) => { nextError = error; });
  await new Promise((resolve) => response.on("end", resolve));
  if (nextError) throw nextError;
  return { response, body: Buffer.concat(chunks) };
};

test("NGO owner and Admin controllers proxy bytes with private security headers", async () => {
  const originalOwner = verificationService.getDocumentForNgo;
  const originalAdmin = verificationService.getDocumentForAdmin;
  const document = { ...doc, size: 13, stream: Readable.from(["private bytes"]) };
  try {
    let ownerIdentity;
    verificationService.getDocumentForNgo = async (userId, documentId) => {
      ownerIdentity = { userId, documentId };
      return { ...document, stream: Readable.from(["private bytes"]) };
    };
    const ownerResult = await streamControllerResponse(controller.getMyDocument, {
      user: { userId: "trusted-user-id" }, params: { documentId: doc.document_id },
    });
    assert.deepEqual(ownerIdentity, { userId: "trusted-user-id", documentId: doc.document_id });
    assert.equal(ownerResult.response.statusCode, 200);
    assert.equal(ownerResult.body.toString(), "private bytes");
    assert.equal(ownerResult.response.headers["Cache-Control"], "private, no-store");
    assert.equal(ownerResult.response.headers["X-Content-Type-Options"], "nosniff");
    assert.equal(ownerResult.response.headers["Content-Type"], "application/pdf");
    assert.equal(ownerResult.response.headers["Content-Length"], "13");
    assert.match(ownerResult.response.headers["Content-Disposition"], /attachment/);

    let adminIdentity;
    verificationService.getDocumentForAdmin = async (ngoId, documentId) => {
      adminIdentity = { ngoId, documentId };
      return { ...document, stream: Readable.from(["admin bytes"]) };
    };
    const adminResult = await streamControllerResponse(controller.getAdminDocument, {
      user: { userId: "admin-user" }, params: { ngoId: "target-ngo-id", documentId: doc.document_id },
    });
    assert.deepEqual(adminIdentity, { ngoId: "target-ngo-id", documentId: doc.document_id });
    assert.equal(adminResult.body.toString(), "admin bytes");
    assert.equal(adminResult.response.statusCode, 200);
    assert.equal(adminResult.response.headers["Cache-Control"], "private, no-store");
  } finally {
    verificationService.getDocumentForNgo = originalOwner;
    verificationService.getDocumentForAdmin = originalAdmin;
  }
});

test("NGO document route authenticates and authorizes NGO role before controller", async () => {
  const routeLayer = ngoRoutes.stack.find((layer) => layer.route?.path === "/me/verification/documents/:documentId");
  assert.ok(routeLayer);
  assert.equal(routeLayer.route.stack[0].handle, authenticate);
  const authResponse = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  await authenticate({ headers: {} }, authResponse, () => assert.fail("anonymous request passed authentication"));
  assert.equal(authResponse.code, 401);

  const roleGuard = routeLayer.route.stack[1].handle;
  const denied = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  roleGuard({ user: { userId: "individual", role: "INDIVIDUAL" } }, denied, () => assert.fail("individual request passed NGO authorization"));
  assert.equal(denied.code, 403);
  const allowed = { user: { userId: "ngo-user", role: "NGO" } };
  roleGuard(allowed, {}, () => { allowed.nextCalled = true; });
  assert.equal(allowed.nextCalled, true);
});

const ngoVerificationService = require("../src/services/ngoVerification.service");
const ngoVerificationRepository = require("../src/repositories/ngoVerification.repository");

test("upload validates every file before writing any object", async () => {
  const attempted = [];
  storage.setStorageAdapter({
    provider: "TEST_STORAGE",
    async put(key) { attempted.push(key); },
    async open() { throw new Error("not used"); },
    async delete() {},
  });
  await assert.rejects(ngoVerificationService.submitVerification("u", {
    registrationCertificate: [{ originalname: "good.pdf", mimetype: "application/pdf", buffer: Buffer.from("%PDF-1.7") }],
    pan: [{ originalname: "bad.exe", mimetype: "application/pdf", buffer: Buffer.from("%PDF-1.7") }],
  }), (error) => error.statusCode === 400);
  assert.deepEqual(attempted, []);
});

test("partial object upload failure compensates every attempted key including the failed attempt", async () => {
  const putKeys = [];
  const deleted = [];
  const originalCreate = ngoVerificationRepository.createSubmission;
  const originalError = console.error;
  let logged;
  storage.setStorageAdapter({
    provider: "TEST_STORAGE",
    async put(key) { putKeys.push(key); if (putKeys.length === 2) { throw new Error("provider response contains private text"); } },
    async open() { throw new Error("not used"); },
    async delete(key) { deleted.push(key); if (deleted.length === 2) throw new Error("cleanup failed"); },
  });
  ngoVerificationRepository.createSubmission = async () => assert.fail("database write must not run after upload failure");
  console.error = (message, details) => { logged = { message, details }; };
  try {
    await assert.rejects(ngoVerificationService.submitVerification("user-id", {
      registrationCertificate: [{ originalname: "registration.pdf", mimetype: "application/pdf", buffer: Buffer.from("%PDF-1.7 cert") }],
      pan: [{ originalname: "pan.png", mimetype: "image/png", buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) }],
    }), /provider response contains private text/);
    assert.equal(putKeys.length, 2);
    assert.deepEqual(deleted, putKeys);
    assert.equal(logged.message, "Private document submission failed");
    assert.equal(JSON.stringify(logged).includes("provider response contains private text"), false);
    assert.equal(JSON.stringify(logged).includes("registration.pdf"), false);
    assert.equal(logged.details.attemptedCount, 2);
    assert.equal(logged.details.failedCleanupCount, 1);
  } finally {
    console.error = originalError;
    ngoVerificationRepository.createSubmission = originalCreate;
  }
});

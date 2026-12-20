const { test, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");

const {
  PROVIDER,
  createSupabasePrivateStorage,
  validateConfiguration,
  withBoundedFetch,
} = require("../src/services/storage/supabasePrivateStorage.adapter");
const privateStorage = require("../src/services/privateDocumentStorage.service");
const createLocalPrivateStorage = require("../src/services/storage/localPrivateStorage.adapter");

const env = {
  SUPABASE_URL: "https://example-project.supabase.co",
  SUPABASE_SECRET_KEY: "test-only-supabase-secret",
  SUPABASE_DOCUMENT_BUCKET: "ngo-verification-documents",
};
const key = () => crypto.randomUUID() + ".pdf";
const collect = async (stream) => {
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
};

afterEach(() => {
  privateStorage.setStorageAdapter(null);
  delete process.env.PRIVATE_DOCUMENT_STORAGE_PROVIDER;
  delete process.env.PRIVATE_DOCUMENT_STORAGE_PATH;
});

test("Supabase adapter uploads without overwrite, opens bytes, and deletes from the configured private bucket", async () => {
  const bytes = Buffer.from("%PDF-1.7 private fixture");
  const calls = [];
  const blob = new Blob([bytes], { type: "application/pdf" });
  const client = { storage: {
    from(bucket) {
      calls.push({ operation: "from", bucket });
      return {
        async upload(objectKey, body, options) { calls.push({ operation: "upload", objectKey, body, options }); return { data: {}, error: null }; },
        async download(objectKey) { calls.push({ operation: "download", objectKey }); return { data: blob, error: null }; },
        async remove(keys) { calls.push({ operation: "remove", keys }); return { data: [], error: null }; },
      };
    },
  } };
  const adapter = createSupabasePrivateStorage({ env, client });
  const objectKey = key();
  await adapter.put(objectKey, bytes, { contentType: "application/pdf" });
  const opened = await adapter.open(objectKey);
  assert.deepEqual(await collect(opened.stream), bytes);
  assert.equal(opened.size, bytes.length);
  await adapter.delete(objectKey);
  assert.equal(adapter.provider, PROVIDER);
  assert.equal(calls.filter((call) => call.operation === "from").every((call) => call.bucket === env.SUPABASE_DOCUMENT_BUCKET), true);
  const upload = calls.find((call) => call.operation === "upload");
  assert.equal(upload.options.upsert, false);
  assert.equal(upload.options.contentType, "application/pdf");
  assert.equal(upload.options.cacheControl, "0");
  assert.match(upload.objectKey, /^[0-9a-f-]{36}\.pdf$/);
  assert.deepEqual(calls.find((call) => call.operation === "remove").keys, [objectKey]);
});

test("Supabase configuration rejects absent credentials, insecure URLs, and invalid buckets", () => {
  assert.throws(() => validateConfiguration({ ...env, SUPABASE_SECRET_KEY: "" }), (error) => error.publicCode === "PRIVATE_STORAGE_NOT_CONFIGURED");
  assert.throws(() => validateConfiguration({ ...env, SUPABASE_URL: "http://example-project.supabase.co" }), (error) => error.publicCode === "PRIVATE_STORAGE_NOT_CONFIGURED");
  assert.throws(() => validateConfiguration({ ...env, SUPABASE_DOCUMENT_BUCKET: "../public" }), (error) => error.publicCode === "PRIVATE_STORAGE_NOT_CONFIGURED");
  assert.equal(validateConfiguration(env).timeout, 10000);
});

test("Supabase adapter accepts 5 MB and 5 MiB private limits while retaining the exact MIME allowlist", async () => {
  const bucketResponse = (overrides = {}) => ({
    data: { public: false, file_size_limit: 5242880, allowed_mime_types: ["application/pdf", "image/jpeg", "image/png"], ...overrides },
    error: null,
  });
  const clientFor = (response) => ({ storage: {
    async getBucket(name) { assert.equal(name, env.SUPABASE_DOCUMENT_BUCKET); return response; },
    from() { throw new Error("not used"); },
  } });
  await createSupabasePrivateStorage({ env, client: clientFor(bucketResponse()) }).verifyConfiguration();
  await createSupabasePrivateStorage({ env, client: clientFor(bucketResponse({ file_size_limit: 5000000 })) }).verifyConfiguration();

  for (const response of [
    bucketResponse({ public: true }),
    bucketResponse({ file_size_limit: 5242881 }),
    bucketResponse({ file_size_limit: 0 }),
    bucketResponse({ allowed_mime_types: ["application/pdf", "image/jpeg"] }),
    bucketResponse({ allowed_mime_types: ["application/pdf", "image/jpeg", "image/png", "text/plain"] }),
  ]) {
    await assert.rejects(createSupabasePrivateStorage({ env, client: clientFor(response) }).verifyConfiguration(), (error) => error.publicCode === "PRIVATE_STORAGE_BUCKET_MISCONFIGURED");
  }
  const missingClient = { storage: { async getBucket() { return { data: null, error: { statusCode: 404 } }; } } };
  await assert.rejects(createSupabasePrivateStorage({ env, client: missingClient }).verifyConfiguration(), (error) => error.publicCode === "PRIVATE_STORAGE_BUCKET_MISCONFIGURED");
});

test("Supabase uploads enforce the exact 5 MiB application boundary", async () => {
  let uploadedSize;
  const client = { storage: { from: () => ({
    async upload(_objectKey, body) { uploadedSize = body.length; return { data: {}, error: null }; },
  }) } };
  const adapter = createSupabasePrivateStorage({ env, client });
  await adapter.put(key(), Buffer.alloc(5 * 1024 * 1024), { contentType: "application/pdf" });
  assert.equal(uploadedSize, 5242880);
  await assert.rejects(adapter.put(key(), Buffer.alloc(5 * 1024 * 1024 + 1), { contentType: "application/pdf" }), (error) => error.statusCode === 400);
});

test("Supabase upload errors are sanitized and bounded fetch aborts a stalled request", async () => {
  const client = { storage: { from: () => ({
    async upload() { return { data: null, error: new Error("sensitive provider response") }; },
  }) } };
  const adapter = createSupabasePrivateStorage({ env, client });
  await assert.rejects(adapter.put(key(), Buffer.from("%PDF-1.0")), (error) => {
    assert.equal(error.statusCode, 503);
    assert.equal(error.message.includes("sensitive provider response"), false);
    return true;
  });

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (_input, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener("abort", () => {
      const error = new Error("aborted"); error.name = "AbortError"; reject(error);
    }, { once: true });
  });
  try {
    await assert.rejects(withBoundedFetch(20)("https://example.invalid"), (error) => error.storageCategory === "timeout");
  } finally { globalThis.fetch = originalFetch; }
});

test("provider-aware facade routes historic local records and Supabase records to their own adapters", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ngo-provider-routing-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  process.env.PRIVATE_DOCUMENT_STORAGE_PATH = root;
  process.env.PRIVATE_DOCUMENT_STORAGE_PROVIDER = "supabase";
  const local = createLocalPrivateStorage(root);
  const localKey = key();
  await local.put(localKey, Buffer.from("%PDF-1.4 local"));
  const openedLocal = await privateStorage.open(localKey, "LOCAL_PRIVATE_FILESYSTEM");
  assert.deepEqual(await collect(openedLocal.stream), Buffer.from("%PDF-1.4 local"));

  const calls = [];
  privateStorage.setStorageAdapter({
    provider: PROVIDER,
    async put() {},
    async open(objectKey) { calls.push(["open", objectKey]); return { stream: require("node:stream").Readable.from(["remote"]), size: 6 }; },
    async delete(objectKey) { calls.push(["delete", objectKey]); },
  });
  const remoteKey = key();
  assert.equal((await collect((await privateStorage.open(remoteKey, PROVIDER)).stream)).toString(), "remote");
  await privateStorage.delete(remoteKey, PROVIDER);
  assert.deepEqual(calls, [["open", remoteKey], ["delete", remoteKey]]);
  await privateStorage.delete(localKey, "LOCAL_PRIVATE_FILESYSTEM");
  await assert.rejects(local.open(localKey), (error) => error.code === "ENOENT");
});
test("production storage configuration fails closed instead of selecting local storage", async () => {
  const oldNodeEnv = process.env.NODE_ENV;
  const oldProvider = process.env.PRIVATE_DOCUMENT_STORAGE_PROVIDER;
  try {
    process.env.NODE_ENV = "production";
    delete process.env.PRIVATE_DOCUMENT_STORAGE_PROVIDER;
    await assert.rejects(privateStorage.assertConfigured(), (error) => error.publicCode === "PRIVATE_STORAGE_NOT_CONFIGURED");
    process.env.PRIVATE_DOCUMENT_STORAGE_PROVIDER = "local";
    await assert.rejects(privateStorage.assertConfigured(), (error) => error.publicCode === "PRIVATE_STORAGE_NOT_CONFIGURED");
  } finally {
    if (oldNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = oldNodeEnv;
    if (oldProvider === undefined) delete process.env.PRIVATE_DOCUMENT_STORAGE_PROVIDER;
    else process.env.PRIVATE_DOCUMENT_STORAGE_PROVIDER = oldProvider;
  }
});

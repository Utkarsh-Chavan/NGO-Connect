const { Readable } = require("node:stream");
const { createClient } = require("@supabase/supabase-js");

const PROVIDER = "SUPABASE_PRIVATE_STORAGE";
const OBJECT_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:pdf|jpg|jpeg|png)$/i;
const DEFAULT_TIMEOUT_MS = 10000;

const storageError = (category, statusCode = 503) => {
  const error = new Error("Private document storage is unavailable");
  error.statusCode = statusCode;
  error.publicCode = statusCode === 404 ? "DOCUMENT_NOT_FOUND" : "DOCUMENT_STORAGE_UNAVAILABLE";
  error.storageCategory = category;
  return error;
};
const validObjectKey = (key) => typeof key === "string" && OBJECT_KEY_PATTERN.test(key);

const validateConfiguration = (env = process.env) => {
  let parsedUrl;
  try { parsedUrl = new URL(env.SUPABASE_URL); } catch { parsedUrl = null; }
  const secret = env.SUPABASE_SECRET_KEY;
  const bucket = env.SUPABASE_DOCUMENT_BUCKET;
  if (!parsedUrl || parsedUrl.protocol !== "https:" || !parsedUrl.hostname
      || typeof secret !== "string" || !secret.trim()
      || typeof bucket !== "string" || !/^[a-z0-9][a-z0-9._-]{0,62}$/i.test(bucket)) {
    const error = new Error("Supabase private document storage configuration is invalid");
    error.statusCode = 503;
    error.publicCode = "PRIVATE_STORAGE_NOT_CONFIGURED";
    throw error;
  }
  return { url: parsedUrl.toString(), secret, bucket, timeout: DEFAULT_TIMEOUT_MS };
};

const withBoundedFetch = (timeoutMs) => async (input, init = {}) => {
  const controller = new AbortController();
  const signal = init.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  const finish = () => clearTimeout(timer);
  try {
    const response = await fetch(input, { ...init, signal });
    if (!response.body) { finish(); return response; }
    const reader = response.body.getReader();
    const body = new ReadableStream({
      async pull(streamController) {
        try {
          const { done, value } = await reader.read();
          if (done) { finish(); streamController.close(); }
          else streamController.enqueue(value);
        } catch (error) { finish(); streamController.error(error); }
      },
      async cancel(reason) { finish(); await reader.cancel(reason); },
    });
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  } catch (error) {
    finish();
    if (error?.name === "AbortError" || controller.signal.aborted) throw storageError("timeout");
    throw storageError("network");
  }
};

const isNotFound = (error) => Number(error?.statusCode || error?.status) === 404;
const createSupabasePrivateStorage = ({ env = process.env, client } = {}) => {
  const config = validateConfiguration(env);
  const supabase = client || createClient(config.url, config.secret, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: withBoundedFetch(config.timeout) },
  });
  const bucket = () => supabase.storage.from(config.bucket);
  return {
    provider: PROVIDER,
    async verifyConfiguration() {
      try {
        const { data, error } = await supabase.storage.getBucket(config.bucket);
        if (error) throw error;
        const allowed = new Set(["application/pdf", "image/jpeg", "image/png"]);
        const actual = Array.isArray(data?.allowed_mime_types) ? new Set(data.allowed_mime_types) : new Set();
        const bucketSizeLimit = Number(data?.file_size_limit);
        if (data?.public !== false
            || !Number.isSafeInteger(bucketSizeLimit)
            || bucketSizeLimit <= 0
            || bucketSizeLimit > 5 * 1024 * 1024
            || actual.size !== allowed.size
            || [...allowed].some((mime) => !actual.has(mime))) {
          const error = new Error("Supabase private document bucket settings are invalid");
          error.statusCode = 503;
          error.publicCode = "PRIVATE_STORAGE_BUCKET_MISCONFIGURED";
          throw error;
        }
      } catch (error) {
        if (error?.publicCode === "PRIVATE_STORAGE_BUCKET_MISCONFIGURED") throw error;
        if (isNotFound(error)) {
          const missingBucket = new Error("Supabase private document bucket is not configured");
          missingBucket.statusCode = 503;
          missingBucket.publicCode = "PRIVATE_STORAGE_BUCKET_MISCONFIGURED";
          throw missingBucket;
        }
        throw storageError("bucket_configuration");
      }
    },
    async put(key, buffer, options = {}) {
      if (!validObjectKey(key) || !Buffer.isBuffer(buffer) || buffer.length === 0 || buffer.length > 5 * 1024 * 1024) {
        const error = new Error("Private document object is invalid"); error.statusCode = 400; throw error;
      }
      try {
        const { error } = await bucket().upload(key, buffer, { contentType: options.contentType, cacheControl: "0", upsert: false });
        if (error) throw error;
      } catch (error) {
        if (error?.storageCategory) throw error;
        throw storageError(isNotFound(error) ? "bucket_unavailable" : "upload_failed");
      }
    },
    async open(key) {
      if (!validObjectKey(key)) { const error = new Error("Private document object key is invalid"); error.statusCode = 400; throw error; }
      try {
        const { data, error } = await bucket().download(key);
        if (error) throw error;
        if (!data || typeof data.stream !== "function") throw storageError("invalid_response");
        return { stream: Readable.fromWeb(data.stream()), size: data.size };
      } catch (error) {
        if (error?.storageCategory) throw error;
        if (isNotFound(error)) throw storageError("object_not_found", 404);
        throw storageError("download_failed");
      }
    },
    async delete(key) {
      if (!validObjectKey(key)) { const error = new Error("Private document object key is invalid"); error.statusCode = 400; throw error; }
      try {
        const { error } = await bucket().remove([key]);
        if (error && !isNotFound(error)) throw error;
      } catch (error) {
        if (error?.storageCategory) throw error;
        throw storageError("delete_failed");
      }
    },
  };
};
module.exports = { PROVIDER, createSupabasePrivateStorage, validateConfiguration, validObjectKey, withBoundedFetch };

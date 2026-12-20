const path = require("node:path");
const createLocalPrivateStorage = require("./storage/localPrivateStorage.adapter");
const {
  PROVIDER: SUPABASE_PROVIDER,
  createSupabasePrivateStorage,
  validateConfiguration: validateSupabaseConfiguration,
} = require("./storage/supabasePrivateStorage.adapter");

let injectedAdapter = null;
let localAdapter = null;
let supabaseAdapter = null;

const createConfigurationError = () => {
  const error = new Error("Private document storage is not configured");
  error.statusCode = 503;
  error.publicCode = "PRIVATE_STORAGE_NOT_CONFIGURED";
  return error;
};
const configuredProvider = () => {
  const provider = process.env.PRIVATE_DOCUMENT_STORAGE_PROVIDER;
  if (process.env.NODE_ENV === "production") {
    if (provider !== "supabase") throw createConfigurationError();
    return "supabase";
  }
  if (!provider || provider === "local") return "local";
  if (provider === "supabase") return "supabase";
  throw createConfigurationError();
};
const getSupabaseAdapter = () => {
  if (!supabaseAdapter) {
    validateSupabaseConfiguration();
    supabaseAdapter = createSupabasePrivateStorage();
  }
  return supabaseAdapter;
};
const getLocalAdapter = () => {
  if (!localAdapter) {
    const configuredRoot = process.env.PRIVATE_DOCUMENT_STORAGE_PATH;
    if (!configuredRoot && process.env.NODE_ENV === "production") throw createConfigurationError();
    const defaultRoot = path.resolve(__dirname, "../../../../.ngo-connect-private-documents");
    localAdapter = createLocalPrivateStorage(configuredRoot || defaultRoot);
  }
  return localAdapter;
};
const getAdapterForProvider = (provider) => {
  if (injectedAdapter && (!provider || injectedAdapter.provider === provider)) return injectedAdapter;
  if (provider === SUPABASE_PROVIDER) return getSupabaseAdapter();
  if (provider === "LOCAL_PRIVATE_FILESYSTEM") return getLocalAdapter();
  if (provider && injectedAdapter?.provider !== provider) {
    const error = new Error("Private document storage provider is unsupported");
    error.statusCode = 503;
    error.publicCode = "DOCUMENT_STORAGE_PROVIDER_UNSUPPORTED";
    throw error;
  }
  return configuredProvider() === "supabase" ? getSupabaseAdapter() : getLocalAdapter();
};
const setStorageAdapter = (adapter) => {
  if (adapter !== null && (
    typeof adapter?.put !== "function" || typeof adapter?.open !== "function"
    || typeof adapter?.delete !== "function" || typeof adapter?.provider !== "string"
  )) throw new TypeError("Private storage adapter must implement provider, put, open, and delete");
  injectedAdapter = adapter;
};
const assertConfigured = async () => {
  const provider = configuredProvider();
  if (provider === "supabase") {
    const adapter = getSupabaseAdapter();
    await adapter.verifyConfiguration();
  } else getLocalAdapter();
};
module.exports = {
  put: (key, buffer, options) => getAdapterForProvider(options?.provider).put(key, buffer, options),
  open: (key, provider) => getAdapterForProvider(provider).open(key),
  delete: (key, provider) => getAdapterForProvider(provider).delete(key),
  provider: () => getAdapterForProvider().provider,
  assertConfigured,
  setStorageAdapter,
};

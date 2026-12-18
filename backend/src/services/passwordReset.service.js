const crypto = require("node:crypto");
const bcrypt = require("bcrypt");
const userRepository = require("../repositories/user.repository");
const passwordResetRepository = require("../repositories/passwordReset.repository");
const transactionRepository = require("../repositories/transaction.repository");
const emailDeliveryService = require("./emailDelivery.service");

const TOKEN_TTL_SECONDS = 60 * 60;
const INVALID_TOKEN_MESSAGE = "Password reset link is invalid or expired";

const createToken = () => {
  const bytes = crypto.randomBytes(32);
  return {
    rawToken: bytes.toString("base64url"),
    tokenHash: crypto.createHash("sha256").update(bytes).digest(),
  };
};

const parseToken = (rawToken) => {
  if (typeof rawToken !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(rawToken)) return null;
  const bytes = Buffer.from(rawToken, "base64url");
  return bytes.length === 32 && bytes.toString("base64url") === rawToken ? bytes : null;
};

const buildResetUrl = (rawToken) => {
  const configuredUrl = process.env.PASSWORD_RESET_URL
    || (process.env.NODE_ENV === "production" && process.env.RENDER_EXTERNAL_HOSTNAME
      ? `https://${process.env.RENDER_EXTERNAL_HOSTNAME}/reset-password`
      : null);
  if (!configuredUrl) throw new Error("Password reset URL is not configured");
  const url = new URL(configuredUrl);
  const localHttp = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && localHttp)) || url.username || url.password) {
    throw new Error("Password reset URL must use HTTPS");
  }
  url.hash = new URLSearchParams({ token: rawToken }).toString();
  return url.toString();
};

const safeLog = (message, error) => {
  const code = typeof error?.code === "string" ? error.code : "REQUEST_FAILED";
  console.error(`[NGO Connect] ${message} (${code})`);
};

const requestPasswordReset = async (email) => {
  try {
    const issued = await transactionRepository.withTransaction(async (client) => {
      const user = await userRepository.lockPasswordResetAccountByEmail(client, email);
      if (!user) return null;
      const { rawToken, tokenHash } = createToken();
      await passwordResetRepository.invalidateOutstandingTokens(client, user.user_id);
      const record = await passwordResetRepository.insertToken(client, {
        userId: user.user_id,
        tokenHash,
        ttlSeconds: TOKEN_TTL_SECONDS,
      });
      return { user, resetUrl: buildResetUrl(rawToken), expiresAt: record.expires_at };
    });
    if (issued) {
      await emailDeliveryService.sendPasswordResetEmail({
        recipient: issued.user.email,
        resetUrl: issued.resetUrl,
        expiresAt: issued.expiresAt,
      });
    }
  } catch (error) {
    safeLog("Password reset request could not be completed", error);
  }
  return { accepted: true };
};

const createInvalidTokenError = () => {
  const error = new Error(INVALID_TOKEN_MESSAGE);
  error.statusCode = 400;
  error.publicCode = "INVALID_OR_EXPIRED_PASSWORD_RESET_TOKEN";
  return error;
};

const resetPassword = async ({ token, password }) => {
  const tokenBytes = parseToken(token);
  if (!tokenBytes) throw createInvalidTokenError();
  const tokenHash = crypto.createHash("sha256").update(tokenBytes).digest();

  const succeeded = await transactionRepository.withTransaction(async (client) => {
    const owner = await passwordResetRepository.findTokenOwner(client, tokenHash);
    if (!owner) return false;
    // Lock the account before token rows, matching request issuance and avoiding lock-order deadlocks.
    const user = await userRepository.lockUserById(client, owner.user_id);
    if (!user) return false;
    const current = await passwordResetRepository.findTokenForUpdate(client, tokenHash);
    if (!current || current.consumed_at || current.invalidated_at
      || new Date(current.expires_at).getTime() <= Date.now()) return false;

    const passwordHash = await bcrypt.hash(password, 10);
    const consumed = await passwordResetRepository.consumeToken(client, current.token_id);
    if (!consumed) return false;
    await userRepository.updatePasswordHash(client, consumed.user_id, passwordHash);
    await passwordResetRepository.invalidateOutstandingTokens(client, consumed.user_id, consumed.token_id);
    return true;
  });
  if (!succeeded) throw createInvalidTokenError();
  return { passwordReset: true };
};

module.exports = { requestPasswordReset, resetPassword, parseToken };

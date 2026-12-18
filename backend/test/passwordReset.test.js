"use strict";

const { afterEach, beforeEach, test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const bcrypt = require("bcrypt");
const service = require("../src/services/passwordReset.service");
const usersRepo = require("../src/repositories/user.repository");
const tokensRepo = require("../src/repositories/passwordReset.repository");
const txRepo = require("../src/repositories/transaction.repository");
const delivery = require("../src/services/emailDelivery.service");
const controller = require("../src/controllers/auth.controller");

const originals = {
  transaction: txRepo.withTransaction,
  lockEmail: usersRepo.lockPasswordResetAccountByEmail,
  lockId: usersRepo.lockUserById,
  updatePassword: usersRepo.updatePasswordHash,
  insert: tokensRepo.insertToken,
  findOwner: tokensRepo.findTokenOwner,
  findForUpdate: tokensRepo.findTokenForUpdate,
  consume: tokensRepo.consumeToken,
  invalidate: tokensRepo.invalidateOutstandingTokens,
};
let accounts;
let tokens;
let emails;
let id = 0;
let originalEnv;

const equalHash = (a, b) => Buffer.from(a).equals(Buffer.from(b));

beforeEach(() => {
  originalEnv = { nodeEnv: process.env.NODE_ENV, url: process.env.PASSWORD_RESET_URL };
  process.env.NODE_ENV = "test";
  process.env.PASSWORD_RESET_URL = "https://ngo.example.test/reset-password";
  accounts = new Map([["user-1", { user_id: "user-1", name: "Test", email: "person@example.test", password_hash: "old-hash", email_verified: false }]]);
  tokens = [];
  emails = [];
  id = 0;
  txRepo.withTransaction = async (callback) => callback({ testClient: true });
  usersRepo.lockPasswordResetAccountByEmail = async (_client, email) => [...accounts.values()].find((u) => u.email === email) || null;
  usersRepo.lockUserById = async (_client, userId) => accounts.has(userId) ? { user_id: userId } : null;
  usersRepo.updatePasswordHash = async (_client, userId, passwordHash) => {
    const account = accounts.get(userId);
    if (!account) return null;
    account.password_hash = passwordHash;
    return { user_id: userId };
  };
  tokensRepo.insertToken = async (_client, input) => {
    const item = { token_id: `token-${++id}`, user_id: input.userId, token_hash: Buffer.from(input.tokenHash), expires_at: new Date(Date.now() + input.ttlSeconds * 1000), consumed_at: null, invalidated_at: null };
    tokens.push(item);
    return { token_id: item.token_id, expires_at: item.expires_at };
  };
  tokensRepo.findTokenOwner = async (_client, hash) => {
    const item = tokens.find((t) => equalHash(t.token_hash, hash));
    return item ? { token_id: item.token_id, user_id: item.user_id } : null;
  };
  tokensRepo.findTokenForUpdate = async (_client, hash) => tokens.find((t) => equalHash(t.token_hash, hash)) || null;
  tokensRepo.consumeToken = async (_client, tokenId) => {
    const item = tokens.find((t) => t.token_id === tokenId);
    if (!item || item.consumed_at || item.invalidated_at || item.expires_at <= new Date()) return null;
    item.consumed_at = new Date();
    return { token_id: tokenId, user_id: item.user_id };
  };
  tokensRepo.invalidateOutstandingTokens = async (_client, userId, except = null) => {
    for (const item of tokens) if (item.user_id === userId && item.token_id !== except && !item.consumed_at && !item.invalidated_at) item.invalidated_at = new Date();
  };
  delivery.setEmailDeliveryAdapter({
    async sendVerificationEmail() {},
    async sendPasswordResetEmail(message) { emails.push(message); },
  });
});

afterEach(() => {
  txRepo.withTransaction = originals.transaction;
  usersRepo.lockPasswordResetAccountByEmail = originals.lockEmail;
  usersRepo.lockUserById = originals.lockId;
  usersRepo.updatePasswordHash = originals.updatePassword;
  tokensRepo.insertToken = originals.insert;
  tokensRepo.findTokenOwner = originals.findOwner;
  tokensRepo.findTokenForUpdate = originals.findForUpdate;
  tokensRepo.consumeToken = originals.consume;
  tokensRepo.invalidateOutstandingTokens = originals.invalidate;
  delivery.setEmailDeliveryAdapter(null);
  if (originalEnv.nodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = originalEnv.nodeEnv;
  if (originalEnv.url === undefined) delete process.env.PASSWORD_RESET_URL; else process.env.PASSWORD_RESET_URL = originalEnv.url;
});

const request = (email = "person@example.test") => service.requestPasswordReset(email);
const tokenFromEmail = () => new URLSearchParams(new URL(emails[0].resetUrl).hash.slice(1)).get("token");

test("issues a cryptographically random token, stores only its SHA-256 hash, and sends through the existing adapter", async () => {
  assert.deepEqual(await request(), { accepted: true });
  const token = tokenFromEmail();
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(tokens.length, 1);
  assert.equal(tokens[0].token_hash.length, 32);
  assert.deepEqual(tokens[0].token_hash, crypto.createHash("sha256").update(Buffer.from(token, "base64url")).digest());
  assert.equal(emails[0].recipient, "person@example.test");
  assert.equal(new URL(emails[0].resetUrl).search, "");
  assert.equal(Math.round((tokens[0].expires_at.getTime() - Date.now()) / 1000), 3600);
});

test("unknown email gets the same accepted result and no email", async () => {
  const logs = [];
  const originalInfo = console.info;
  console.info = (message) => logs.push(message);
  let unknown;
  let known;
  try {
    unknown = await request("unknown@example.test");
    known = await request("person@example.test");
  } finally { console.info = originalInfo; }
  assert.deepEqual(unknown, known);
  assert.equal(emails.length, 1);
  assert.ok(logs.includes("[NGO Connect] Password reset stage=account_lookup outcome=no_match_delivery_skipped"));
  assert.ok(logs.includes("[NGO Connect] Password reset stage=token_issue outcome=committed"));
  assert.ok(logs.includes("[NGO Connect] Password reset stage=resend_delivery outcome=accepted"));
  assert.equal(logs.join(" ").includes("unknown@example.test"), false);
  assert.equal(logs.join(" ").includes("person@example.test"), false);
  assert.equal(logs.join(" ").includes(tokenFromEmail()), false);
});

test("reset stores a bcrypt hash, consumes token, invalidates siblings and does not verify the account", async () => {
  await request();
  const rawToken = tokenFromEmail();
  tokens.push({ token_id: "token-sibling", user_id: "user-1", token_hash: crypto.randomBytes(32), expires_at: new Date(Date.now() + 3600000), consumed_at: null, invalidated_at: null });
  await service.resetPassword({ token: rawToken, password: "new secure password" });
  assert.equal(await bcrypt.compare("new secure password", accounts.get("user-1").password_hash), true);
  assert.equal(tokens[0].consumed_at instanceof Date, true);
  assert.equal(tokens[1].invalidated_at instanceof Date, true);
  assert.equal(accounts.get("user-1").email_verified, false);
  await assert.rejects(service.resetPassword({ token: rawToken, password: "another new password" }), { publicCode: "INVALID_OR_EXPIRED_PASSWORD_RESET_TOKEN" });
});

test("rejects malformed, unknown, expired, invalidated and reused tokens", async () => {
  await assert.rejects(service.resetPassword({ token: "bad", password: "a sufficiently long password" }), { publicCode: "INVALID_OR_EXPIRED_PASSWORD_RESET_TOKEN" });
  await assert.rejects(service.resetPassword({ token: crypto.randomBytes(32).toString("base64url"), password: "a sufficiently long password" }), { publicCode: "INVALID_OR_EXPIRED_PASSWORD_RESET_TOKEN" });
  await request();
  const rawToken = tokenFromEmail();
  tokens[0].expires_at = new Date(Date.now() - 1);
  await assert.rejects(service.resetPassword({ token: rawToken, password: "a sufficiently long password" }), { publicCode: "INVALID_OR_EXPIRED_PASSWORD_RESET_TOKEN" });
  tokens[0].expires_at = new Date(Date.now() + 3600000);
  tokens[0].invalidated_at = new Date();
  await assert.rejects(service.resetPassword({ token: rawToken, password: "a sufficiently long password" }), { publicCode: "INVALID_OR_EXPIRED_PASSWORD_RESET_TOKEN" });
});

test("forgot-password controller returns the same generic 202 for known and unknown addresses", async () => {
  const responses = [];
  for (const email of ["person@example.test", "missing@example.test"]) {
    const res = { status(code) { this.code = code; return this; }, json(body) { responses.push({ code: this.code, body }); return this; } };
    await controller.forgotPassword({ body: { email } }, res);
  }
  assert.equal(responses[0].code, 202);
  assert.deepEqual(responses[0], responses[1]);
});

test("email delivery failure remains indistinguishable to forgot-password caller", async () => {
  const sensitiveValue = "person@example.test-resetToken-secretPassword-secretApiCredential";
  const deliveryError = new Error(sensitiveValue);
  deliveryError.code = "secretApiCredential";
  delivery.setEmailDeliveryAdapter({ async sendVerificationEmail() {}, async sendPasswordResetEmail() { throw deliveryError; } });
  const originalError = console.error;
  const logs = [];
  console.error = (message) => logs.push(message);
  try { assert.deepEqual(await request(), { accepted: true }); }
  finally { console.error = originalError; }
  assert.equal(logs.length, 1);
  assert.match(logs[0], /stage=resend_delivery outcome=failed code=UNKNOWN$/);
  assert.equal(logs.join(" ").includes(sensitiveValue), false);
});

"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const createResendEmailAdapter = require("../src/services/resendEmail.adapter");
const emailDeliveryService = require("../src/services/emailDelivery.service");

test("Resend adapter sends a verification message through the official email endpoint", async () => {
  let requestedUrl;
  let requestOptions;
  const adapter = createResendEmailAdapter({
    apiKey: "unit-test-only-key",
    fetchImpl: async (url, options) => {
      requestedUrl = url;
      requestOptions = options;
      return { ok: true, status: 200 };
    },
  });

  const result = await adapter.sendVerificationEmail({
    recipient: "person@example.test",
    verificationUrl: "https://ngo.example.test/verify?source=email&name=<test>",
    expiresAt: "2030-01-01T00:00:00.000Z",
  });

  assert.equal(requestedUrl, "https://api.resend.com/emails");
  assert.equal(requestOptions.method, "POST");
  assert.equal(requestOptions.headers["Content-Type"], "application/json");
  assert.equal(requestOptions.headers.Authorization.startsWith("Bearer "), true);
  const body = JSON.parse(requestOptions.body);
  assert.equal(body.from, "onboarding@resend.dev");
  assert.deepEqual(body.to, ["person@example.test"]);
  assert.equal(body.subject, "Verify your NGO Connect email address");
  assert.match(body.html, /&amp;/);
  assert.match(body.html, /&lt;test&gt;/);
  assert.match(body.text, /https:\/\/ngo\.example\.test\/verify\?source=email&name=<test>/);
  assert.deepEqual(result, { mode: "email" });
});

test("Resend adapter sends password reset through the same configured email provider", async () => {
  let requestOptions;
  const adapter = createResendEmailAdapter({
    apiKey: "unit-test-only-key",
    fetchImpl: async (url, options) => {
      assert.equal(url, "https://api.resend.com/emails");
      requestOptions = options;
      return { ok: true, status: 200 };
    },
  });
  const result = await adapter.sendPasswordResetEmail({
    recipient: "person@example.test",
    resetUrl: "https://ngo.example.test/reset-password#token=abc",
    expiresAt: "2030-01-01T00:00:00.000Z",
  });
  const body = JSON.parse(requestOptions.body);
  assert.equal(body.from, "onboarding@resend.dev");
  assert.deepEqual(body.to, ["person@example.test"]);
  assert.equal(body.subject, "Reset your NGO Connect password");
  assert.match(body.html, /Choose a new password/);
  assert.match(body.text, /#token=abc/);
  assert.deepEqual(result, { mode: "email" });
});

test("Resend API failures are sanitized and do not expose provider response details", async () => {
  const adapter = createResendEmailAdapter({
    apiKey: "unit-test-only-key",
    fetchImpl: async () => ({ ok: false, status: 401, text: async () => "sensitive provider response" }),
  });

  await assert.rejects(
    adapter.sendVerificationEmail({
      recipient: "person@example.test",
      verificationUrl: "https://ngo.example.test/verify#token",
      expiresAt: new Date(),
    }),
    (error) => error.code === "RESEND_API_ERROR"
      && error.statusCode === 503
      && !error.message.includes("sensitive provider response"),
  );
});

test("production delivery loads the Resend key from environment and uses configured sender", async () => {
  const original = {
    nodeEnv: process.env.NODE_ENV,
    apiKey: process.env.RESEND_API_KEY,
    from: process.env.RESEND_FROM_EMAIL,
    fetch: globalThis.fetch,
  };
  let requestBody;

  try {
    process.env.NODE_ENV = "test";
    process.env.RESEND_API_KEY = "unit-test-only-key";
    process.env.RESEND_FROM_EMAIL = "onboarding@resend.dev";
    globalThis.fetch = async (_url, options) => {
      requestBody = JSON.parse(options.body);
      return { ok: true, status: 200 };
    };
    emailDeliveryService.setEmailDeliveryAdapter(null);

    const result = await emailDeliveryService.sendVerificationEmail({
      recipient: "verified@example.test",
      verificationUrl: "https://ngo.example.test/verify#token",
      expiresAt: new Date(),
    });

    assert.deepEqual(result, { mode: "email" });
    assert.equal(requestBody.from, "onboarding@resend.dev");
    assert.deepEqual(requestBody.to, ["verified@example.test"]);
  } finally {
    emailDeliveryService.setEmailDeliveryAdapter(null);
    if (original.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = original.nodeEnv;
    if (original.apiKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = original.apiKey;
    if (original.from === undefined) delete process.env.RESEND_FROM_EMAIL;
    else process.env.RESEND_FROM_EMAIL = original.from;
    globalThis.fetch = original.fetch;
  }
});

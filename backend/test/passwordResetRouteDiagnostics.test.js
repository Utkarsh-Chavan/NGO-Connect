"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const passwordResetService = require("../src/services/passwordReset.service");
const authRoutes = require("../src/routes/auth.routes");

const postForgotPassword = async (payload) => {
  const app = express();
  app.use(express.json());
  app.use("/api/auth", authRoutes);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  try {
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    await response.text();
    return response.status;
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
};

test("forgot-password route and controller emit static entry diagnostics without request data", async () => {
  const originalRequest = passwordResetService.requestPasswordReset;
  const originalInfo = console.info;
  const logs = [];
  const privateEmail = "private-person@example.test";
  passwordResetService.requestPasswordReset = async () => ({ accepted: true });
  console.info = (message) => logs.push(message);
  try {
    const status = await postForgotPassword({ email: privateEmail });
    assert.equal(status, 202);
  } finally {
    passwordResetService.requestPasswordReset = originalRequest;
    console.info = originalInfo;
  }
  assert.ok(logs.includes("[NGO Connect] Password reset request stage=route_entry"));
  assert.ok(logs.includes("[NGO Connect] Password reset request stage=controller_entry"));
  assert.equal(logs.join(" ").includes(privateEmail), false);
});

test("forgot-password route entry is logged before validation rejects the request", async () => {
  const originalRequest = passwordResetService.requestPasswordReset;
  const originalInfo = console.info;
  const logs = [];
  let serviceCalled = false;
  passwordResetService.requestPasswordReset = async () => { serviceCalled = true; };
  console.info = (message) => logs.push(message);
  try {
    const status = await postForgotPassword({ email: "invalid-address" });
    assert.equal(status, 400);
  } finally {
    passwordResetService.requestPasswordReset = originalRequest;
    console.info = originalInfo;
  }
  assert.equal(serviceCalled, false);
  assert.ok(logs.includes("[NGO Connect] Password reset request stage=route_entry"));
  assert.equal(logs.includes("[NGO Connect] Password reset request stage=controller_entry"), false);
  assert.equal(logs.join(" ").includes("invalid-address"), false);
});

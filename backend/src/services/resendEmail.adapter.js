"use strict";

const RESEND_EMAILS_URL = "https://api.resend.com/emails";
const DEFAULT_SENDER = "onboarding@resend.dev";

const escapeHtml = (value) => String(value)
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&#39;");

const createResendError = (code) => {
  const error = new Error("Verification email delivery is temporarily unavailable");
  error.code = code;
  error.statusCode = 503;
  return error;
};

const createResendEmailAdapter = ({ apiKey, from = DEFAULT_SENDER, fetchImpl = globalThis.fetch } = {}) => {
  if (typeof apiKey !== "string" || !apiKey.trim()) {
    throw new TypeError("A Resend API key is required to configure email delivery.");
  }
  if (typeof from !== "string" || !from.trim()) {
    throw new TypeError("A Resend sender address is required to configure email delivery.");
  }
  if (typeof fetchImpl !== "function") {
    throw new TypeError("This Node.js runtime must provide fetch for Resend email delivery.");
  }

  return Object.freeze({
    async sendVerificationEmail({ recipient, verificationUrl, expiresAt }) {
      const expiry = new Date(expiresAt);
      const expiryText = Number.isNaN(expiry.getTime())
        ? "This verification link expires soon."
        : `This verification link expires on ${expiry.toUTCString()}.`;
      const safeUrl = escapeHtml(verificationUrl);
      const html = [
        "<!doctype html>",
        '<html lang="en"><body style="font-family:Arial,sans-serif;line-height:1.5;color:#1f2937">',
        "<h1>Verify your NGO Connect email</h1>",
        "<p>Confirm your email address to finish creating your account.</p>",
        `<p><a href="${safeUrl}" style="display:inline-block;padding:12px 18px;background:#166534;color:#fff;text-decoration:none;border-radius:6px">Verify email</a></p>`,
        `<p>${escapeHtml(expiryText)}</p>`,
        `<p>If the button does not work, copy this link into your browser:<br><a href="${safeUrl}">${safeUrl}</a></p>`,
        "<p>If you did not request this email, you can ignore it.</p>",
        "</body></html>",
      ].join("");
      const text = [
        "Verify your NGO Connect email",
        "Confirm your email address to finish creating your account.",
        verificationUrl,
        expiryText,
        "If you did not request this email, you can ignore it.",
      ].join("\n\n");

      return send({ recipient, subject: "Verify your NGO Connect email address", html, text });
    },

    async sendPasswordResetEmail({ recipient, resetUrl, expiresAt }) {
      const expiry = new Date(expiresAt);
      const expiryText = Number.isNaN(expiry.getTime())
        ? "This password reset link expires in one hour."
        : `This password reset link expires on ${expiry.toUTCString()}.`;
      const safeUrl = escapeHtml(resetUrl);
      const html = [
        "<!doctype html>",
        '<html lang="en"><body style="font-family:Arial,sans-serif;line-height:1.5;color:#1f2937">',
        "<h1>Reset your NGO Connect password</h1>",
        "<p>We received a request to reset the password for your account.</p>",
        `<p><a href="${safeUrl}" style="display:inline-block;padding:12px 18px;background:#166534;color:#fff;text-decoration:none;border-radius:6px">Choose a new password</a></p>`,
        `<p>${escapeHtml(expiryText)}</p>`,
        `<p>If the button does not work, copy this link into your browser:<br><a href="${safeUrl}">${safeUrl}</a></p>`,
        "<p>If you did not request this email, you can ignore it. Your password will not change.</p>",
        "</body></html>",
      ].join("");
      const text = ["Reset your NGO Connect password", "We received a request to reset the password for your account.", resetUrl, expiryText, "If you did not request this email, you can ignore it."].join("\n\n");
      return send({ recipient, subject: "Reset your NGO Connect password", html, text });
    },
  });

  async function send({ recipient, subject, html, text }) {
      let response;
      try {
        response = await fetchImpl(RESEND_EMAILS_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from,
            to: [recipient],
            subject,
            html,
            text,
          }),
          signal: AbortSignal.timeout(15000),
        });
      } catch {
        throw createResendError("RESEND_NETWORK_ERROR");
      }

      if (!response?.ok) throw createResendError("RESEND_API_ERROR");
      return { mode: "email" };
  }
};

module.exports = createResendEmailAdapter;

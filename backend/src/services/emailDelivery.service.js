const createResendEmailAdapter = require("./resendEmail.adapter");

let adapter = null;

const configuredResendAdapter = () => {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) return null;

  return createResendEmailAdapter({
    apiKey,
    from: process.env.RESEND_FROM_EMAIL?.trim() || "onboarding@resend.dev",
  });
};

const createDeliveryError = () => {
  const error = new Error("Verification delivery is temporarily unavailable");
  error.code = "EMAIL_DELIVERY_NOT_CONFIGURED";
  error.publicCode = "EMAIL_DELIVERY_NOT_CONFIGURED";
  error.statusCode = 503;
  return error;
};

const logDevelopmentDelivery = (message) => {
  if (process.env.NODE_ENV === "development") {
    console.info(`[NGO Connect] ${message}`);
  }
};

const assertDeliveryConfigured = () => {
  if (process.env.NODE_ENV !== "development" && !adapter && !configuredResendAdapter()) {
    throw createDeliveryError();
  }
};

const setEmailDeliveryAdapter = (nextAdapter) => {
  if (nextAdapter !== null && typeof nextAdapter?.sendVerificationEmail !== "function") {
    throw new TypeError("Email delivery adapter must implement sendVerificationEmail");
  }
  adapter = nextAdapter;
};

const developmentTerminalAdapter = Object.freeze({
  async sendVerificationEmail({ verificationUrl }) {
    // Validate the final URL before reporting local delivery as successful.
    const link = new URL(verificationUrl).toString();
    console.info("\n[NGO Connect] Local email verification link:\n%s\n", link);
    return { mode: "development" };
  },
  async sendPasswordResetEmail({ resetUrl }) {
    const link = new URL(resetUrl).toString();
    console.info("\n[NGO Connect] Local password reset link:\n%s\n", link);
    return { mode: "development" };
  },
});

const sendVerificationEmail = async ({ recipient, verificationUrl, expiresAt }) => {
  assertDeliveryConfigured();
  if (process.env.NODE_ENV === "development") {
    // Local delivery is explicitly isolated from provider adapters.
    logDevelopmentDelivery("Delivery adapter invoked (local terminal).");
    try {
      const result = await developmentTerminalAdapter.sendVerificationEmail({ recipient, verificationUrl, expiresAt });
      logDevelopmentDelivery("Local delivery succeeded.");
      return result;
    } catch (error) {
      const code = typeof error?.code === "string" ? error.code : "EMAIL_DELIVERY_FAILED";
      logDevelopmentDelivery(`Local delivery failed (${code}).`);
      throw error;
    }
  }

  const deliveryAdapter = adapter || configuredResendAdapter();
  if (!deliveryAdapter) throw createDeliveryError();
  await deliveryAdapter.sendVerificationEmail({ recipient, verificationUrl, expiresAt });
  return { mode: "email" };
};

const sendPasswordResetEmail = async ({ recipient, resetUrl, expiresAt }) => {
  assertDeliveryConfigured();
  if (process.env.NODE_ENV === "development") {
    logDevelopmentDelivery("Password reset delivery adapter invoked (local terminal).");
    const result = await developmentTerminalAdapter.sendPasswordResetEmail({ recipient, resetUrl, expiresAt });
    logDevelopmentDelivery("Local password reset delivery succeeded.");
    return result;
  }
  const deliveryAdapter = adapter || configuredResendAdapter();
  if (typeof deliveryAdapter?.sendPasswordResetEmail !== "function") throw createDeliveryError();
  await deliveryAdapter.sendPasswordResetEmail({ recipient, resetUrl, expiresAt });
  return { mode: "email" };
};

module.exports = {
  sendVerificationEmail,
  sendPasswordResetEmail,
  assertDeliveryConfigured,
  setEmailDeliveryAdapter,
};

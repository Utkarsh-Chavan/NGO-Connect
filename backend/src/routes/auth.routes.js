const express = require("express");

const {
  registerValidator,
  loginValidator,
  verificationTokenValidator,
  resendVerificationValidator,
  forgotPasswordValidator,
  resetPasswordValidator,
} = require("../validators/auth.validator");
const validateRequest = require("../middleware/validation.middleware");
const authController = require("../controllers/auth.controller");
const { forgotPasswordIpLimit, forgotPasswordEmailLimit, resetPasswordIpLimit } = require("../middleware/passwordResetRateLimit.middleware");

const router = express.Router();

const logForgotPasswordRouteEntry = (_req, _res, next) => {
  console.info("[NGO Connect] Password reset request stage=route_entry");
  next();
};

router.post(
  "/register",
  registerValidator,
  validateRequest,
  authController.register
);

router.post(
  "/login",
  loginValidator,
  validateRequest,
  authController.login
);

router.post(
  "/verify-email",
  verificationTokenValidator,
  validateRequest,
  authController.verifyEmail
);

router.post(
  "/resend-verification",
  resendVerificationValidator,
  validateRequest,
  authController.resendVerification
);

router.post(
  "/forgot-password",
  logForgotPasswordRouteEntry,
  forgotPasswordIpLimit,
  forgotPasswordValidator,
  validateRequest,
  forgotPasswordEmailLimit,
  authController.forgotPassword
);

router.post(
  "/reset-password",
  resetPasswordIpLimit,
  resetPasswordValidator,
  validateRequest,
  authController.resetPassword
);

module.exports = router;

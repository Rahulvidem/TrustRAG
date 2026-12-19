import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import jwt from "jsonwebtoken";
import Organization from "../models/Organization.js";
import User from "../models/User.js";
import { config } from "../config/env.js";
import { recordAuditEvent } from "../services/auditLog.js";
import {
  isPasswordResetEmailConfigured,
  sendPasswordResetEmail,
} from "../services/passwordResetEmail.js";

const passwordMinLength = 12;
const passwordMaxBytes = 72;
const sessionDurationMs = 8 * 60 * 60 * 1000;
const passwordResetDurationMs = 30 * 60 * 1000;

function respondError(response, status, message) {
  response.status(status).json({ success: false, message });
}

function publicUser(user) {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    organizationId: user.organizationId?.toString() || null,
  };
}

function validateEmail(email) {
  if (
    typeof email !== "string"
    || email.trim().length > 254
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  ) {
    return false;
  }

  return true;
}

function validatePassword(password) {
  if (
    typeof password !== "string"
    || password.length < passwordMinLength
    || Buffer.byteLength(password, "utf8") > passwordMaxBytes
  ) {
    return `Password must be at least ${passwordMinLength} characters and no more than ${passwordMaxBytes} UTF-8 bytes.`;
  }

  return null;
}

function validateCredentials({ name, email, password }, includeName = false) {
  if (!validateEmail(email)) {
    return "Enter a valid email address.";
  }

  const passwordError = validatePassword(password);
  if (passwordError) return passwordError;

  if (includeName && (typeof name !== "string" || name.trim().length < 2 || name.trim().length > 120)) {
    return "Name must be between 2 and 120 characters.";
  }

  return null;
}

function validateOrganizationName(name) {
  if (typeof name !== "string" || name.trim().length < 2 || name.trim().length > 160) {
    return "Organization name must be between 2 and 160 characters.";
  }
  return null;
}

function ensureAuthenticationConfigured(response) {
  if (!config.mongoUri || !config.jwtSecret) {
    respondError(response, 503, "Authentication is not configured. Set MONGODB_URI and JWT_SECRET on the server.");
    return false;
  }

  if (Buffer.byteLength(config.jwtSecret, "utf8") < 32) {
    respondError(response, 503, "JWT_SECRET must be at least 32 bytes. Generate a strong random secret on the server.");
    return false;
  }

  return true;
}

function setSessionCookie(response, user) {
  const token = jwt.sign(
    {
      sub: user._id.toString(),
      sessionVersion: user.sessionVersion || 0,
    },
    config.jwtSecret,
    { algorithm: "HS256", expiresIn: "8h" },
  );

  response.cookie(config.sessionCookieName, token, {
    httpOnly: true,
    secure: config.nodeEnv === "production",
    sameSite: "strict",
    maxAge: sessionDurationMs,
    path: "/",
  });
}

export async function register(request, response) {
  const { name, email, password, organizationName } = request.body || {};
  const credentialError = validateCredentials({ name, email, password }, true);
  if (credentialError) {
    respondError(response, 400, credentialError);
    return;
  }

  const organizationError = validateOrganizationName(organizationName);
  if (organizationError) {
    respondError(response, 400, organizationError);
    return;
  }

  if (!ensureAuthenticationConfigured(response)) return;

  const normalizedEmail = email.trim().toLowerCase();
  const existingUser = await User.exists({ email: normalizedEmail });
  if (existingUser) {
    respondError(response, 409, "An account with this email already exists.");
    return;
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const organization = await Organization.create({ name: organizationName.trim() });
  let user;
  try {
    user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      passwordHash,
      role: "organization_admin",
      organizationId: organization._id,
    });
  } catch (error) {
    try {
      await Organization.deleteOne({ _id: organization._id });
    } catch (cleanupError) {
      console.error("Could not remove organization after failed registration.", cleanupError.name || "Error");
    }
    if (error?.code === 11000) {
      respondError(response, 409, "An account with this email already exists.");
      return;
    }
    throw error;
  }

  await recordAuditEvent({
    organizationId: organization._id,
    userId: user._id,
    action: "organization.register",
    resourceType: "organization",
    resourceId: organization._id,
  });

  setSessionCookie(response, user);
  response.status(201).json({
    success: true,
    data: { user: publicUser(user) },
  });
}

export async function login(request, response) {
  const { email, password } = request.body || {};
  const credentialError = validateCredentials({ email, password });
  if (credentialError) {
    respondError(response, 400, credentialError);
    return;
  }

  if (!ensureAuthenticationConfigured(response)) return;

  const user = await User.findOne({ email: email.trim().toLowerCase() })
    .select("+passwordHash +sessionVersion");
  if (!user || !user.isActive || !(await bcrypt.compare(password, user.passwordHash))) {
    respondError(response, 401, "Email or password is incorrect.");
    return;
  }

  if (user.organizationId) {
    await recordAuditEvent({
      organizationId: user.organizationId,
      userId: user._id,
      action: "auth.login",
      resourceType: "user",
      resourceId: user._id,
    });
  }

  setSessionCookie(response, user);
  response.status(200).json({
    success: true,
    data: { user: publicUser(user) },
  });
}

export async function requestPasswordReset(request, response, options = {}) {
  const sendEmail = options?.sendEmail || sendPasswordResetEmail;
  const { email } = request.body || {};
  if (!validateEmail(email)) {
    respondError(response, 400, "Enter a valid email address.");
    return;
  }

  if (!ensureAuthenticationConfigured(response)) return;
  if (!isPasswordResetEmailConfigured()) {
    respondError(response, 503, "Password-reset email is not configured on the server.");
    return;
  }

  const user = await User.findOne({
    email: email.trim().toLowerCase(),
    isActive: true,
  });
  if (user) {
    const token = randomBytes(32).toString("base64url");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    user.passwordResetTokenHash = tokenHash;
    user.passwordResetExpiresAt = new Date(Date.now() + passwordResetDurationMs);
    await user.save();

    const resetUrl = `${config.frontendUrl}/reset-password/${token}`;
    try {
      await sendEmail({
        email: user.email,
        name: user.name,
        resetUrl,
      });
    } catch (error) {
      console.error(
        "Password-reset email delivery failed.",
        error.code || error.name || "Error",
      );
    }
  }

  response.status(200).json({
    success: true,
    data: {
      message: "If an active account matches that email, a password reset link will be sent.",
    },
  });
}

export async function resetPassword(request, response) {
  const { token, password } = request.body || {};
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{32,128}$/.test(token)) {
    respondError(response, 400, "This password-reset link is invalid or expired.");
    return;
  }

  const passwordError = validatePassword(password);
  if (passwordError) {
    respondError(response, 400, passwordError);
    return;
  }

  if (!ensureAuthenticationConfigured(response)) return;

  const now = new Date();
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const user = await User.findOne({
    passwordResetTokenHash: tokenHash,
    passwordResetExpiresAt: { $gt: now },
    isActive: true,
  });
  if (!user) {
    respondError(response, 400, "This password-reset link is invalid or expired.");
    return;
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const updateTime = new Date();
  const update = await User.updateOne(
    {
      _id: user._id,
      passwordResetTokenHash: tokenHash,
      passwordResetExpiresAt: { $gt: updateTime },
      isActive: true,
    },
    {
      $set: { passwordHash },
      $unset: {
        passwordResetTokenHash: 1,
        passwordResetExpiresAt: 1,
      },
      $inc: { sessionVersion: 1 },
    },
  );
  if (update.modifiedCount !== 1) {
    respondError(response, 400, "This password-reset link is invalid or expired.");
    return;
  }

  if (user.organizationId) {
    await recordAuditEvent({
      organizationId: user.organizationId,
      userId: user._id,
      action: "auth.password_reset",
      resourceType: "user",
      resourceId: user._id,
    });
  }

  response.status(200).json({
    success: true,
    data: { message: "Password updated. Sign in with your new password." },
  });
}

export function logout(_request, response) {
  response.clearCookie(config.sessionCookieName, {
    httpOnly: true,
    secure: config.nodeEnv === "production",
    sameSite: "strict",
    path: "/",
  });
  response.status(200).json({
    success: true,
    data: { message: "Signed out." },
  });
}

export function currentUser(request, response) {
  response.status(200).json({
    success: true,
    data: { user: request.user },
  });
}

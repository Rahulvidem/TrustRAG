import nodemailer from "nodemailer";
import { config } from "../config/env.js";

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character]);
}

export function isPasswordResetEmailConfigured() {
  return Boolean(config.smtpHost && config.smtpFrom)
    && Boolean(config.smtpUser) === Boolean(config.smtpPassword);
}

export async function sendPasswordResetEmail(
  { email, name, resetUrl },
  { transporter } = {},
) {
  if (!isPasswordResetEmailConfigured()) {
    const error = new Error("Password-reset SMTP settings are incomplete.");
    error.code = "SMTP_NOT_CONFIGURED";
    throw error;
  }

  const ownsTransporter = !transporter;
  const mailTransport = transporter || nodemailer.createTransport({
    host: config.smtpHost,
    port: config.smtpPort,
    secure: config.smtpSecure,
    ...(config.smtpUser
      ? { auth: { user: config.smtpUser, pass: config.smtpPassword } }
      : {}),
  });

  try {
    await mailTransport.sendMail({
      from: config.smtpFrom,
      to: email,
      subject: "Reset your TrustRAG password",
      text: `Hello ${name},\n\nUse this link to reset your TrustRAG password. It expires in 30 minutes:\n${resetUrl}\n\nIf you did not request this, you can ignore this email.`,
      html: `<p>Hello ${escapeHtml(name)},</p><p>Use this link to reset your TrustRAG password. It expires in 30 minutes:</p><p><a href="${escapeHtml(resetUrl)}">Reset password</a></p><p>If you did not request this, you can ignore this email.</p>`,
    });
  } finally {
    if (ownsTransporter) mailTransport.close();
  }
}

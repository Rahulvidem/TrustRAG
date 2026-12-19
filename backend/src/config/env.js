import "dotenv/config";
import { fileURLToPath } from "node:url";

const defaultOrigins = "http://localhost:5173,http://127.0.0.1:5173";
const port = Number.parseInt(process.env.PORT || "5050", 10);
const smtpPort = Number.parseInt(process.env.SMTP_PORT || "587", 10);
const frontendUrl = new URL(process.env.FRONTEND_URL || "http://localhost:5173");

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535.");
}

if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
  throw new Error("SMTP_PORT must be an integer between 1 and 65535.");
}

if (
  !["http:", "https:"].includes(frontendUrl.protocol)
  || frontendUrl.username
  || frontendUrl.password
  || frontendUrl.search
  || frontendUrl.hash
) {
  throw new Error("FRONTEND_URL must be an HTTP(S) origin or base URL without credentials or query values.");
}

export const config = {
  port,
  nodeEnv: process.env.NODE_ENV || "development",
  mongoUri: process.env.MONGODB_URI || "",
  jwtSecret: process.env.JWT_SECRET || "",
  aiServiceUrl: (process.env.AI_SERVICE_URL || "http://127.0.0.1:8000").replace(/\/+$/, ""),
  aiServiceApiKey: process.env.AI_SERVICE_API_KEY || "",
  frontendUrl: frontendUrl.toString().replace(/\/+$/, ""),
  smtpHost: process.env.SMTP_HOST || "",
  smtpPort,
  smtpSecure: process.env.SMTP_SECURE === "true",
  smtpUser: process.env.SMTP_USER || "",
  smtpPassword: process.env.SMTP_PASSWORD || "",
  smtpFrom: process.env.SMTP_FROM || "",
  storageDirectory: fileURLToPath(new URL("../../storage", import.meta.url)),
  sessionCookieName: "trustrag_session",
  corsOrigins: (process.env.CORS_ORIGIN || defaultOrigins)
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
};

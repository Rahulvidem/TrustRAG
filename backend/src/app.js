import cors from "cors";
import express from "express";
import helmet from "helmet";
import { config } from "./config/env.js";
import authRouter from "./routes/auth.routes.js";
import errorHandler from "./middleware/errorHandler.js";
import notFound from "./middleware/notFound.js";
import apiRateLimiter from "./middleware/rateLimiter.js";
import healthRouter from "./routes/health.routes.js";
import documentsRouter from "./routes/documents.routes.js";
import chatRouter from "./routes/chat.routes.js";
import usersRouter from "./routes/users.routes.js";
import auditLogsRouter from "./routes/auditLogs.routes.js";
import dashboardRouter from "./routes/dashboard.routes.js";
import cookieParser from "cookie-parser";

const app = express();

app.disable("x-powered-by");
app.use(helmet());
app.use(cors({
  origin(origin, callback) {
    if (!origin || config.corsOrigins.includes(origin)) {
      callback(null, true);
      return;
    }
    const error = new Error("Origin is not allowed by CORS.");
    error.status = 403;
    callback(error);
  },
  credentials: true,
}));
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());
app.use("/api", apiRateLimiter);

app.get("/", (_request, response) => {
  response.status(200).json({
    success: true,
    data: { service: "trustrag-api", health: "/api/health" },
  });
});

app.use("/api/health", healthRouter);
app.use("/api/auth", authRouter);
app.use("/api/documents", documentsRouter);
app.use("/api/chat", chatRouter);
app.use("/api/users", usersRouter);
app.use("/api/audit-logs", auditLogsRouter);
app.use("/api/dashboard", dashboardRouter);
app.use(notFound);
app.use(errorHandler);

export default app;

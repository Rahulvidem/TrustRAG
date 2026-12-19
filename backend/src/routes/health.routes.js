import { Router } from "express";
import { config } from "../config/env.js";
import { getDatabaseStatus } from "../config/database.js";

const healthRouter = Router();

healthRouter.get("/", (_request, response) => {
  response.status(200).json({
    success: true,
    data: {
      status: "ok",
      service: "trustrag-api",
      dependencies: {
        database: config.mongoUri ? getDatabaseStatus() : "not_configured",
      },
      timestamp: new Date().toISOString(),
    },
  });
});

export default healthRouter;

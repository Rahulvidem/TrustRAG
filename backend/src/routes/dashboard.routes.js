import { Router } from "express";
import {
  getDashboardActivity,
  getDashboardStats,
} from "../controllers/dashboard.controller.js";
import {
  requireAuthentication,
  requireOrganization,
} from "../middleware/auth.js";

const dashboardRouter = Router();

dashboardRouter.use(requireAuthentication, requireOrganization);
dashboardRouter.get("/stats", getDashboardStats);
dashboardRouter.get("/activity", getDashboardActivity);

export default dashboardRouter;

import { Router } from "express";
import { listAuditLogs } from "../controllers/auditLogs.controller.js";
import {
  authorizeRoles,
  requireAuthentication,
  requireOrganization,
} from "../middleware/auth.js";

const auditLogsRouter = Router();

auditLogsRouter.use(
  requireAuthentication,
  requireOrganization,
  authorizeRoles("organization_admin", "super_admin"),
);
auditLogsRouter.get("/", listAuditLogs);

export default auditLogsRouter;

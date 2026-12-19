import { Router } from "express";
import {
  deleteDocument,
  getDocument,
  listDocuments,
  uploadDocuments as saveUploadedDocuments,
} from "../controllers/documents.controller.js";
import { authorizeRoles, requireAuthentication, requireOrganization } from "../middleware/auth.js";
import { uploadDocuments } from "../middleware/documentUpload.js";

const documentsRouter = Router();
const requireOrganizationAdmin = authorizeRoles("organization_admin");

documentsRouter.use(requireAuthentication, requireOrganization);
documentsRouter.post(
  "/upload",
  requireOrganizationAdmin,
  uploadDocuments,
  saveUploadedDocuments,
);
documentsRouter.get("/", listDocuments);
documentsRouter.get("/:id", getDocument);
documentsRouter.delete("/:id", requireOrganizationAdmin, deleteDocument);

export default documentsRouter;

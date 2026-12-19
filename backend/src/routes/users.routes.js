import { Router } from "express";
import {
  createUser,
  listUsers,
  updateUser,
} from "../controllers/users.controller.js";
import {
  authorizeRoles,
  requireAuthentication,
  requireOrganization,
} from "../middleware/auth.js";

const usersRouter = Router();

usersRouter.use(
  requireAuthentication,
  requireOrganization,
  authorizeRoles("organization_admin", "super_admin"),
);
usersRouter.get("/", listUsers);
usersRouter.post("/", createUser);
usersRouter.patch("/:id", updateUser);

export default usersRouter;

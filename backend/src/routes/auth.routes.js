import { Router } from "express";
import {
  currentUser,
  login,
  logout,
  register,
  requestPasswordReset,
  resetPassword,
} from "../controllers/auth.controller.js";
import authRateLimiter from "../middleware/authRateLimiter.js";
import { requireAuthentication } from "../middleware/auth.js";
import requireTrustedOrigin from "../middleware/requireTrustedOrigin.js";

const authRouter = Router();

authRouter.use(requireTrustedOrigin);
authRouter.post("/register", authRateLimiter, register);
authRouter.post("/login", authRateLimiter, login);
authRouter.post("/forgot-password", authRateLimiter, requestPasswordReset);
authRouter.post("/reset-password", authRateLimiter, resetPassword);
authRouter.post("/logout", logout);
authRouter.get("/me", requireAuthentication, currentUser);

export default authRouter;

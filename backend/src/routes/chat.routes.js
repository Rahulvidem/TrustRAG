import { Router } from "express";
import {
  askQuestion,
  deleteConversation,
  getConversation,
  listConversations,
} from "../controllers/chat.controller.js";
import {
  requireAuthentication,
  requireOrganization,
} from "../middleware/auth.js";

const chatRouter = Router();

chatRouter.use(requireAuthentication, requireOrganization);
chatRouter.get("/conversations", listConversations);
chatRouter.get("/conversations/:id", getConversation);
chatRouter.delete("/conversations/:id", deleteConversation);
chatRouter.post("/ask", askQuestion);

export default chatRouter;

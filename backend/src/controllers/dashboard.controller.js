import AuditLog from "../models/AuditLog.js";
import Document from "../models/Document.js";
import User from "../models/User.js";
import { getReadableDocumentFilter } from "../services/documentAccess.js";

const defaultActivityLimit = 5;
const maximumActivityLimit = 10;

function respondError(response, status, message) {
  response.status(status).json({ success: false, message });
}

function parseActivityLimit(query) {
  const limit = query.limit === undefined
    ? defaultActivityLimit
    : Number(query.limit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > maximumActivityLimit) {
    return null;
  }
  return limit;
}

export async function getDashboardStats(request, response) {
  const documentFilter = getReadableDocumentFilter(request.user);
  const questionFilter = {
    organizationId: request.organizationId,
    action: "chat.ask",
  };
  if (request.user.role === "employee") {
    questionFilter.userId = request.user.id;
  }

  const [totalDocuments, processedDocuments, failedDocuments, totalQuestions, totalUsers] =
    await Promise.all([
      Document.countDocuments(documentFilter),
      Document.countDocuments({ ...documentFilter, processingStatus: "processed" }),
      Document.countDocuments({ ...documentFilter, processingStatus: "failed" }),
      AuditLog.countDocuments(questionFilter),
      request.user.role === "employee"
        ? null
        : User.countDocuments({
          organizationId: request.organizationId,
          isActive: true,
        }),
    ]);

  response.status(200).json({
    success: true,
    data: {
      totalDocuments,
      processedDocuments,
      failedDocuments,
      totalQuestions,
      totalUsers,
    },
  });
}

export async function getDashboardActivity(request, response) {
  const limit = parseActivityLimit(request.query);
  if (limit === null) {
    respondError(
      response,
      400,
      `Limit must be an integer between 1 and ${maximumActivityLimit}.`,
    );
    return;
  }

  const filter = { organizationId: request.organizationId };
  if (request.user.role === "employee") {
    filter.userId = request.user.id;
  }

  const logs = await AuditLog.find(filter)
    .select("userId action createdAt")
    .populate("userId", "name")
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit)
    .lean();

  response.status(200).json({
    success: true,
    data: {
      activity: logs.map((log) => ({
        id: log._id.toString(),
        action: log.action,
        userName: log.userId?.name || "System",
        createdAt: log.createdAt,
      })),
    },
  });
}

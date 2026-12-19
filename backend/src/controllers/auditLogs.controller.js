import AuditLog from "../models/AuditLog.js";

const defaultPageSize = 50;
const maximumPageSize = 100;

function respondError(response, status, message) {
  response.status(status).json({ success: false, message });
}

function parsePagination(query) {
  const page = query.page === undefined ? 1 : Number(query.page);
  const limit = query.limit === undefined ? defaultPageSize : Number(query.limit);
  const skip = (page - 1) * limit;
  if (
    !Number.isSafeInteger(page)
    || page < 1
    || !Number.isSafeInteger(limit)
    || limit < 1
    || limit > maximumPageSize
    || !Number.isSafeInteger(skip)
  ) {
    return null;
  }
  return { page, limit, skip };
}

function serializeAuditLog(log) {
  const actor = log.userId && typeof log.userId === "object"
    ? { id: log.userId._id.toString(), name: log.userId.name }
    : null;
  return {
    id: log._id.toString(),
    user: actor,
    action: log.action,
    resourceType: log.resourceType,
    resourceId: log.resourceId,
    outcome: log.outcome,
    createdAt: log.createdAt,
  };
}

export async function listAuditLogs(request, response) {
  const pagination = parsePagination(request.query);
  if (!pagination) {
    respondError(
      response,
      400,
      `Page must be a positive integer and limit must be between 1 and ${maximumPageSize}.`,
    );
    return;
  }

  const filter = { organizationId: request.organizationId };
  const [logs, total] = await Promise.all([
    AuditLog.find(filter)
      .select("userId action resourceType resourceId outcome createdAt")
      .populate("userId", "name")
      .sort({ createdAt: -1, _id: -1 })
      .skip(pagination.skip)
      .limit(pagination.limit)
      .lean(),
    AuditLog.countDocuments(filter),
  ]);

  response.status(200).json({
    success: true,
    data: {
      logs: logs.map(serializeAuditLog),
      pagination: {
        page: pagination.page,
        limit: pagination.limit,
        total,
        pages: Math.ceil(total / pagination.limit),
      },
    },
  });
}

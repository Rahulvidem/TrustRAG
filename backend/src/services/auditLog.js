import AuditLog from "../models/AuditLog.js";

export async function recordAuditEvent({
  organizationId,
  userId = null,
  action,
  resourceType,
  resourceId = null,
  outcome = "success",
}, { session } = {}) {
  const event = {
    organizationId,
    userId,
    action,
    resourceType,
    resourceId: resourceId?.toString() || null,
    outcome,
  };
  if (session) {
    const [auditEvent] = await AuditLog.create([event], { session });
    return auditEvent;
  }
  return AuditLog.create(event);
}

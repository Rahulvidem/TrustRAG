import mongoose from "mongoose";

const auditLogSchema = new mongoose.Schema({
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Organization",
    required: true,
    index: true,
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    default: null,
  },
  action: {
    type: String,
    required: true,
    trim: true,
    maxlength: 100,
  },
  resourceType: {
    type: String,
    required: true,
    trim: true,
    maxlength: 80,
  },
  resourceId: {
    type: String,
    default: null,
    maxlength: 120,
  },
  outcome: {
    type: String,
    enum: ["success", "denied", "failure"],
    required: true,
  },
}, { timestamps: { createdAt: true, updatedAt: false } });

auditLogSchema.index({ organizationId: 1, createdAt: -1 });
auditLogSchema.index({ organizationId: 1, action: 1, createdAt: -1 });

const AuditLog = mongoose.models.AuditLog
  || mongoose.model("AuditLog", auditLogSchema);

export default AuditLog;

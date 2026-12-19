import mongoose from "mongoose";

const permissionSchema = new mongoose.Schema({
  userIds: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
  }],
  roles: [{
    type: String,
    enum: ["organization_admin", "employee"],
  }],
}, { _id: false });

const documentSchema = new mongoose.Schema({
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Organization",
    required: true,
    index: true,
  },
  uploadedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
  },
  originalName: {
    type: String,
    required: true,
    trim: true,
    maxlength: 255,
  },
  storageKey: {
    type: String,
    required: true,
    unique: true,
  },
  fileType: {
    type: String,
    enum: ["pdf", "docx"],
    required: true,
  },
  fileSize: {
    type: Number,
    required: true,
    min: 1,
  },
  processingStatus: {
    type: String,
    enum: ["uploaded", "processing", "processed", "failed"],
    default: "uploaded",
    required: true,
  },
  processingError: {
    type: String,
    default: "",
    maxlength: 1000,
  },
  permissions: {
    type: permissionSchema,
    default: () => ({ userIds: [], roles: [] }),
  },
}, { timestamps: true });

documentSchema.index({ organizationId: 1, processingStatus: 1, createdAt: -1 });
documentSchema.index({ organizationId: 1, "permissions.userIds": 1 });

const Document = mongoose.models.Document
  || mongoose.model("Document", documentSchema);

export default Document;

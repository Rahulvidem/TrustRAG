import mongoose from "mongoose";

const userSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true,
    maxlength: 120,
  },
  email: {
    type: String,
    required: true,
    unique: true,
    index: true,
    lowercase: true,
    trim: true,
    maxlength: 254,
  },
  passwordHash: {
    type: String,
    required: true,
    select: false,
  },
  role: {
    type: String,
    enum: ["super_admin", "organization_admin", "employee"],
    required: true,
    default: "employee",
  },
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Organization",
    default: null,
  },
  isActive: {
    type: Boolean,
    default: true,
  },
  sessionVersion: {
    type: Number,
    default: 0,
    select: false,
  },
  passwordResetTokenHash: {
    type: String,
    select: false,
  },
  passwordResetExpiresAt: {
    type: Date,
    select: false,
  },
}, { timestamps: true });

userSchema.index({ organizationId: 1, role: 1 });
userSchema.index({ passwordResetTokenHash: 1 }, { sparse: true });

const User = mongoose.models.User || mongoose.model("User", userSchema);

export default User;

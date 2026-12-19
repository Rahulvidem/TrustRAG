import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import Organization from "../models/Organization.js";
import User from "../models/User.js";
import { recordAuditEvent } from "../services/auditLog.js";

const passwordMinLength = 12;
const passwordMaxBytes = 72;
const maximumUsers = 500;
const manageableRoles = ["employee", "organization_admin"];

class UserManagementError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function respondError(response, status, message) {
  response.status(status).json({ success: false, message });
}

function serializeUser(user) {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export async function listUsers(request, response) {
  const users = await User.find({ organizationId: request.organizationId })
    .select("name email role isActive createdAt updatedAt")
    .sort({ name: 1, _id: 1 })
    .limit(maximumUsers)
    .lean();

  response.status(200).json({
    success: true,
    data: { users: users.map(serializeUser) },
  });
}

export async function createUser(request, response) {
  const { name, email, password, role = "employee" } = request.body || {};
  const normalizedName = typeof name === "string" ? name.trim() : "";
  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";

  if (normalizedName.length < 2 || normalizedName.length > 120) {
    respondError(response, 400, "Name must be between 2 and 120 characters.");
    return;
  }
  if (
    normalizedEmail.length > 254
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)
  ) {
    respondError(response, 400, "Enter a valid email address.");
    return;
  }
  if (
    typeof password !== "string"
    || password.length < passwordMinLength
    || Buffer.byteLength(password, "utf8") > passwordMaxBytes
  ) {
    respondError(
      response,
      400,
      `Password must be at least ${passwordMinLength} characters and no more than ${passwordMaxBytes} UTF-8 bytes.`,
    );
    return;
  }
  if (!manageableRoles.includes(role)) {
    respondError(response, 400, "Choose an employee or organization-admin role.");
    return;
  }

  const passwordHash = await bcrypt.hash(password, 12);
  let user;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const organizationUpdate = await Organization.updateOne(
        { _id: request.organizationId },
        { $inc: { accessControlVersion: 1 } },
        { session },
      );
      if (organizationUpdate.matchedCount !== 1) {
        throw new UserManagementError(404, "Organization not found.");
      }

      [user] = await User.create([{
        name: normalizedName,
        email: normalizedEmail,
        passwordHash,
        role,
        organizationId: request.organizationId,
      }], { session });

      await recordAuditEvent({
        organizationId: request.organizationId,
        userId: request.user.id,
        action: "user.create",
        resourceType: "user",
        resourceId: user._id,
      }, { session });
    });
  } catch (error) {
    if (error instanceof UserManagementError) {
      respondError(response, error.status, error.message);
      return;
    }
    if (error?.code === 11000) {
      respondError(response, 409, "An account with this email already exists.");
      return;
    }
    throw error;
  } finally {
    await session.endSession();
  }

  response.status(201).json({
    success: true,
    data: { user: serializeUser(user) },
  });
}

export async function updateUser(request, response) {
  if (!mongoose.isValidObjectId(request.params.id)) {
    respondError(response, 404, "User not found.");
    return;
  }

  const changes = request.body || {};
  const keys = Object.keys(changes);
  if (
    keys.length === 0
    || keys.some((key) => !["role", "isActive"].includes(key))
    || (changes.role !== undefined && !manageableRoles.includes(changes.role))
    || (changes.isActive !== undefined && typeof changes.isActive !== "boolean")
  ) {
    respondError(response, 400, "Only a valid role or active status can be updated.");
    return;
  }

  const session = await mongoose.startSession();
  let updatedUser;
  try {
    await session.withTransaction(async () => {
      updatedUser = null;
      const organizationUpdate = await Organization.updateOne(
        { _id: request.organizationId },
        { $inc: { accessControlVersion: 1 } },
        { session },
      );
      if (organizationUpdate.matchedCount !== 1) {
        throw new UserManagementError(404, "Organization not found.");
      }

      const user = await User.findOne({
        _id: request.params.id,
        organizationId: request.organizationId,
      }).session(session);
      if (!user) {
        throw new UserManagementError(404, "User not found.");
      }
      if (user.role === "super_admin" && request.user.role !== "super_admin") {
        throw new UserManagementError(
          403,
          "Only a super administrator can modify this account.",
        );
      }

      const changesOwnAccess = user._id.toString() === request.user.id
        && (
          changes.role !== undefined && changes.role !== user.role
          || changes.isActive === false
        );
      if (changesOwnAccess) {
        throw new UserManagementError(
          409,
          "You cannot change or disable your own access.",
        );
      }

      const isRemovingActiveAdmin = user.role === "organization_admin"
        && user.isActive
        && (
          changes.role === "employee"
          || changes.isActive === false
        );
      if (isRemovingActiveAdmin) {
        const remainingAdmins = await User.countDocuments({
          organizationId: request.organizationId,
          role: "organization_admin",
          isActive: true,
          _id: { $ne: user._id },
        }).session(session);
        if (remainingAdmins === 0) {
          throw new UserManagementError(
            409,
            "The organization must keep at least one active administrator.",
          );
        }
      }

      if (changes.role !== undefined) user.role = changes.role;
      if (changes.isActive !== undefined) user.isActive = changes.isActive;
      await user.save({ session });

      await recordAuditEvent({
        organizationId: request.organizationId,
        userId: request.user.id,
        action: "user.update",
        resourceType: "user",
        resourceId: user._id,
      }, { session });
      updatedUser = user;
    });
  } catch (error) {
    if (error instanceof UserManagementError) {
      respondError(response, error.status, error.message);
      return;
    }
    throw error;
  } finally {
    await session.endSession();
  }

  response.status(200).json({
    success: true,
    data: { user: serializeUser(updatedUser) },
  });
}

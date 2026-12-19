import jwt from "jsonwebtoken";
import User from "../models/User.js";
import { config } from "../config/env.js";

function unauthorized(response) {
  response.status(401).json({
    success: false,
    message: "Please sign in to continue.",
  });
}

export async function requireAuthentication(request, response, next) {
  const token = request.cookies?.[config.sessionCookieName];
  if (!token || !config.jwtSecret) {
    unauthorized(response);
    return;
  }

  let claims;
  try {
    claims = jwt.verify(token, config.jwtSecret, { algorithms: ["HS256"] });
  } catch {
    unauthorized(response);
    return;
  }

  if (typeof claims !== "object" || typeof claims.sub !== "string") {
    unauthorized(response);
    return;
  }

  const user = await User.findById(claims.sub)
    .select("name email role organizationId isActive +sessionVersion")
    .lean();

  const tokenSessionVersion = Number.isSafeInteger(claims.sessionVersion)
    ? claims.sessionVersion
    : 0;
  if (
    !user
    || !user.isActive
    || tokenSessionVersion !== (user.sessionVersion || 0)
  ) {
    unauthorized(response);
    return;
  }

  request.user = {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    organizationId: user.organizationId?.toString() || null,
  };
  next();
}

export function authorizeRoles(...allowedRoles) {
  return function roleAuthorization(request, response, next) {
    if (!request.user) {
      unauthorized(response);
      return;
    }

    if (!allowedRoles.includes(request.user.role)) {
      response.status(403).json({
        success: false,
        message: "Your account does not have permission to perform this action.",
      });
      return;
    }

    next();
  };
}

export function requireOrganization(request, response, next) {
  if (!request.user) {
    unauthorized(response);
    return;
  }

  if (!request.user.organizationId) {
    response.status(403).json({
      success: false,
      message: "An organization membership is required for this action.",
    });
    return;
  }

  request.organizationId = request.user.organizationId;
  next();
}

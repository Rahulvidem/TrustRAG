import { config } from "../config/env.js";

function requireTrustedOrigin(request, response, next) {
  const origin = request.get("origin");

  if (origin && !config.corsOrigins.includes(origin)) {
    response.status(403).json({
      success: false,
      message: "Request origin is not allowed.",
    });
    return;
  }

  next();
}

export default requireTrustedOrigin;

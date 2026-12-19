import { Navigate, Outlet, useLocation } from "react-router-dom";
import { LoadingState } from "./ApiState.jsx";
import { useAuth } from "../context/useAuth.js";

export function RequireAuthentication() {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return <LoadingState label="Checking your session..." />;
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return <Outlet />;
}

export function RequireRoles({ roles }) {
  const { user, loading } = useAuth();

  if (loading) {
    return <LoadingState label="Checking permissions..." />;
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (!roles.includes(user.role)) {
    return <Navigate to="/" replace />;
  }

  return <Outlet />;
}

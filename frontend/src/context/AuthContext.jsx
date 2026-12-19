import { useCallback, useEffect, useMemo, useState } from "react";
import AuthContext from "./authContext.js";
import api, { getPayload } from "../services/api.js";

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    api.get("/auth/me", { signal: controller.signal })
      .then((response) => setUser(getPayload(response).user || null))
      .catch((error) => {
        if (!controller.signal.aborted && error.response?.status !== 401) {
          setUser(null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  const establishSession = useCallback((authenticatedUser) => {
    setUser(authenticatedUser);
  }, []);

  const signOut = useCallback(async () => {
    await api.post("/auth/logout");
    setUser(null);
  }, []);

  const value = useMemo(() => ({
    user,
    loading,
    establishSession,
    signOut,
  }), [user, loading, establishSession, signOut]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

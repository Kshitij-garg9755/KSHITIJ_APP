import { useEffect, useState } from "react";
import { authApi, type AuthUser } from "@/auth/api";
import { AuthContext } from "@/auth/context";
import { socialApi } from "@/social/api";

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const handleExpiredSession = () => setUser(null);
    window.addEventListener("auth:session-expired", handleExpiredSession);
    let active = true;
    authApi
      .currentUser()
      .then(({ user: currentUser }) => {
        if (active) setUser(currentUser);
      })
      .catch((requestError: unknown) => {
        if (!active) return;
        if (requestError instanceof Error && requestError.message !== "Authentication required") {
          setError("Unable to reach the authentication server.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      window.removeEventListener("auth:session-expired", handleExpiredSession);
    };
  }, []);

  const setAuthenticatedUser = (authenticatedUser: AuthUser) => {
    setError(null);
    setUser(authenticatedUser);
  };

  const logout = async () => {
    try {
      await socialApi.clearPresence();
    } catch (requestError) {
      console.error("Could not clear online presence during logout.", requestError);
    }
    const pushToken = localStorage.getItem("kshitij.push-token");
    if (pushToken) {
      try {
        await socialApi.unregisterPushToken(pushToken);
        localStorage.removeItem("kshitij.push-token");
      } catch (requestError) {
        console.error("Could not unregister push notifications during logout.", requestError);
      }
    }
    await authApi.logout();
    setUser(null);
  };

  const completeAccountAction = () => {
    setError(null);
    setUser(null);
  };

  const value = { user, loading, error, setAuthenticatedUser, logout, completeAccountAction };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}


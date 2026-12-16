import { createContext } from "react";
import type { AuthUser } from "@/auth/api";

export type AuthContextValue = {
  user: AuthUser | null;
  loading: boolean;
  error: string | null;
  setAuthenticatedUser: (user: AuthUser) => void;
  logout: () => Promise<void>;
  completeAccountAction: () => void;
};

export const AuthContext = createContext<AuthContextValue | null>(null);

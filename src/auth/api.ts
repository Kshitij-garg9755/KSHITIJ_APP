import { apiRequestUrl, fetchApiRequest, parseApiResponse } from "@/utils/apiUrl";

export type AuthUser = {
  id: number;
  username: string;
  email: string;
  full_name: string;
  role: "student" | "admin";
};

export type AuthResult = { user: AuthUser; username: string };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetchApiRequest(apiRequestUrl(path), {
    ...init,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { detail?: unknown } | null;
    throw new Error(getErrorMessage(body?.detail) || "Authentication request failed.");
  }

  if (response.status === 204) return undefined as T;
  return parseApiResponse<T>(response);
}

function getErrorMessage(detail: unknown): string | undefined {
  if (typeof detail === "string") {
    return detail;
  }

  if (Array.isArray(detail)) {
    const messages = detail
      .map((item) => {
        if (typeof item !== "object" || item === null || !("msg" in item)) {
          return undefined;
        }
        return typeof item.msg === "string" ? item.msg : undefined;
      })
      .filter((message): message is string => message !== undefined);
    return messages.length > 0 ? messages.join("; ") : undefined;
  }

  return undefined;
}

export const authApi = {
  register: (fullName: string, email: string, password: string) =>
    request<AuthResult>("/auth/register", {
      method: "POST",
      body: JSON.stringify({ full_name: fullName, email, password }),
    }),
  login: (username: string, password: string) =>
    request<{ user: AuthUser }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  requestPasswordReset: (email: string) =>
    request<{ message: string }>("/auth/password-reset/request", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),
  resetPassword: (token: string, newPassword: string) =>
    request<{ password_reset: boolean }>("/auth/password-reset/confirm", {
      method: "POST",
      body: JSON.stringify({ token, new_password: newPassword }),
    }),
  currentUser: () => request<{ user: AuthUser }>("/auth/me"),
  logout: () => request<void>("/auth/logout", { method: "POST" }),
  deactivateAccount: (password: string) =>
    request<{ deactivated: boolean }>("/me/deactivate", {
      method: "POST",
      body: JSON.stringify({ password }),
    }),
  requestAccountDeletion: (password: string) =>
    request<{ deletion_requested_at: number; grace_period_seconds: number }>("/me/delete-request", {
      method: "POST",
      body: JSON.stringify({ password }),
    }),
};

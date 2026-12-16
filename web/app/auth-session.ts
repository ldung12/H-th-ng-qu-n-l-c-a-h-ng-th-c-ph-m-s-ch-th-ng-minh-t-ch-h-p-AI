/** [Phiên đăng nhập] Đọc token/user từ localStorage và đồng bộ trạng thái đăng nhập giữa các tab. */

export interface AuthSessionUser {
  id: number;
  username: string;
  role: string;
  email?: string;
  full_name?: string;
  phone?: string;
  created_at?: string | null;
}

export interface AuthSession {
  token: string;
  user: AuthSessionUser;
}

function isAuthSessionUser(value: unknown): value is AuthSessionUser {
  if (typeof value !== "object" || value === null) return false;
  const user = value as Record<string, unknown>;
  return (
    typeof user.id === "number" &&
    typeof user.username === "string" &&
    typeof user.role === "string"
  );
}

export function readAuthSession(): AuthSession | null {
  const token = localStorage.getItem("gm_admin_token") || localStorage.getItem("gm_token");
  const savedUser = localStorage.getItem("gm_user");
  if (!token || !savedUser) return null;

  try {
    const user: unknown = JSON.parse(savedUser);
    return isAuthSessionUser(user) ? { token, user } : null;
  } catch {
    return null;
  }
}

export function subscribeToAuthChanges(
  onChange: (session: AuthSession | null) => void,
): () => void {
  const handleStorage = (event: StorageEvent) => {
    if (
      event.key !== null &&
      !["gm_token", "gm_user", "gm_admin_token"].includes(event.key)
    ) {
      return;
    }
    onChange(readAuthSession());
  };

  window.addEventListener("storage", handleStorage);
  return () => window.removeEventListener("storage", handleStorage);
}

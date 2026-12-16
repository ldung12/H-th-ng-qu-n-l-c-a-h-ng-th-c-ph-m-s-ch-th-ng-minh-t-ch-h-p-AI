/**
 * Smart API client for GreenMart.
 * Automatically handles:
 * 1. Dynamic hostname resolution (localhost vs 127.0.0.1) based on current browser URL
 * 2. Fallback between 127.0.0.1:8000 and localhost:8000
 * 3. Next.js internal proxy rewrite (/api/py/...)
 * 4. User-friendly Vietnamese error messages when the backend is offline
 */

export function getApiBaseUrl(): string {
  if (process.env.NEXT_PUBLIC_API_URL) {
    return process.env.NEXT_PUBLIC_API_URL;
  }
  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    if (host === "localhost") return "http://localhost:8000";
    if (host === "127.0.0.1") return "http://127.0.0.1:8000";
    if (host) return "/api/py";
  }
  return "http://127.0.0.1:8000";
}

export async function smartFetch(endpoint: string, options?: RequestInit): Promise<Response> {
  const base = getApiBaseUrl();
  const cleanPath = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;

  // 1. Try direct primary URL
  try {
    const primaryUrl = `${base}${cleanPath}`;
    return await fetch(primaryUrl, options);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.includes("Failed to fetch") && !msg.includes("NetworkError") && !msg.includes("Failed to connect")) {
      throw err;
    }

    // 2. Try alternate host (127.0.0.1 <-> localhost)
    const altBase = base.includes("127.0.0.1")
      ? base.replace("127.0.0.1", "localhost")
      : base.replace("localhost", "127.0.0.1");
    try {
      const altUrl = `${altBase}${cleanPath}`;
      return await fetch(altUrl, options);
    } catch {
      // 3. Try Next.js internal proxy rewrite (/api/py/...)
      try {
        return await fetch(`/api/py${cleanPath}`, options);
      } catch {
        throw new Error(
          "Không thể kết nối đến máy chủ Backend tại port 8000 (Failed to fetch). Vui lòng đảm bảo server backend đang chạy (chạy start-api.bat hoặc chọn 'Run All' trong VS Code)."
        );
      }
    }
  }
}

export async function responseError(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (typeof body !== "object" || body === null) {
      return `Yêu cầu thất bại (${response.status})`;
    }

    const errorBody = body as Record<string, unknown>;
    if (typeof errorBody.detail === "string") {
      return errorBody.detail;
    }
    if (Array.isArray(errorBody.detail)) {
      return errorBody.detail
        .map((error: unknown) => {
          if (typeof error === "string") return error;
          if (typeof error === "object" && error !== null) {
            const message = (error as Record<string, unknown>).msg;
            if (typeof message === "string") return message;
          }
          return JSON.stringify(error);
        })
        .join("; ");
    }
    if (typeof errorBody.message === "string") {
      return errorBody.message;
    }
  } catch {
    // ignore
  }
  return `Yêu cầu thất bại (${response.status})`;
}

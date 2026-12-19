// The one way the web app calls the server. The browser sends the sign-in cookie by itself.

/** Fired when the server says nobody is signed in here any more. */
export const SIGNED_OUT = "pots:signed-out";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { ...(typeof init?.body === "string" ? { "Content-Type": "application/json" } : {}), ...(init?.headers || {}) },
  });
  if (res.status === 401) window.dispatchEvent(new Event(SIGNED_OUT));
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const detail = Array.isArray(body.detail) ? body.detail.map((d: { msg: string }) => d.msg).join(", ") : body.detail;
    throw new ApiError(detail || `HTTP ${res.status}`, res.status);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

export const post = <T>(path: string, body: unknown = {}) => request<T>(path, { method: "POST", body: JSON.stringify(body) });

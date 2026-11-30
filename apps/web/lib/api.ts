import { env } from "./env";

export class ApiError extends Error {
  constructor(public status: number, message: string, public body?: unknown, public code?: string) {
    super(message);
  }
}

/** Fetch JSON from the STEWRA API (through the /api rewrite, cookies included). */
export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, headers, ...rest } = init;
  const res = await fetch(`${env.apiBase}${path}`, {
    credentials: "include",
    cache: "no-store",
    ...rest,
    headers: { ...(json !== undefined ? { "content-type": "application/json" } : {}), ...(headers || {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const text = await res.text();
  let body: unknown = undefined;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = text;
  }
  if (!res.ok) {
    const b = body && typeof body === "object" ? (body as { error?: unknown; message?: unknown }) : {};
    const msg = (b.message ? String(b.message) : "") || (b.error ? String(b.error) : "") || res.statusText || "Request failed";
    throw new ApiError(res.status, msg, body, b.error ? String(b.error) : undefined);
    throw new ApiError(res.status, msg, body);
  }
  return body as T;
}

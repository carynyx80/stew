import { env } from "./env";

export class ApiError extends Error {
  constructor(public status: number, message: string, public body?: unknown) {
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
    const errField = body && typeof body === "object" && "error" in body ? String((body as { error: unknown }).error) : "";
    const msg = errField || res.statusText || "Request failed";
    throw new ApiError(res.status, msg, body);
  }
  return body as T;
}

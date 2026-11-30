import { ZodError, type ZodTypeAny, type z } from "zod";

export class ApiError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string, code = "BAD_REQUEST", details?: unknown) => new ApiError(400, code, msg, details);
export const unauthorized = (msg = "Not signed in") => new ApiError(401, "UNAUTHORIZED", msg);
export const forbidden = (msg = "Forbidden") => new ApiError(403, "FORBIDDEN", msg);
export const notFound = (msg = "Not found") => new ApiError(404, "NOT_FOUND", msg);
export const conflict = (msg: string, code = "CONFLICT") => new ApiError(409, code, msg);
export const unavailable = (msg: string, code = "UNAVAILABLE") => new ApiError(503, code, msg);

/** Validate with a zod schema; throws ApiError(400) with issues on failure. */
export function parse<S extends ZodTypeAny>(schema: S, data: unknown): z.output<S> {
  const r = schema.safeParse(data ?? {});
  if (!r.success) throw badRequest(r.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "), "VALIDATION", r.error.issues);
  return r.data;
}

export { ZodError };

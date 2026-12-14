import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { AppError, RateLimitError } from "./errors";

export type MappedError = {
  status: number;
  code: string;
  message: string;
  details?: unknown;
  /** Extra HTTP response headers (e.g. Retry-After). */
  headers?: Record<string, string>;
};

/** Pure conversion of any thrown value into an HTTP-shaped error description. */
export function mapError(error: unknown): MappedError {
  if (error instanceof RateLimitError) {
    return {
      status: error.statusCode,
      code: error.code,
      message: error.message,
      details: error.details,
      headers: { "Retry-After": String(error.retryAfterSeconds) },
    };
  }

  if (error instanceof AppError) {
    return {
      status: error.statusCode,
      code: error.code,
      message: error.message,
      details: error.details,
    };
  }

  if (error instanceof ZodError) {
    return {
      status: 400,
      code: "VALIDATION_ERROR",
      message: "Input validation failed.",
      details: error.issues.map((e) => ({
        field: e.path.join("."),
        message: e.message,
      })),
    };
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") {
      return { status: 409, code: "CONFLICT", message: "Resource already exists." };
    }
    if (error.code === "P2025") {
      return { status: 404, code: "NOT_FOUND", message: "Resource not found." };
    }
  }

  return {
    status: 500,
    code: "INTERNAL_SERVER_ERROR",
    message: "Unexpected server error.",
  };
}

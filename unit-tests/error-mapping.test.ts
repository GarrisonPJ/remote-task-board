import { describe, it, expect } from "vitest";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { mapError } from "@/lib/error-mapping";
import { AppError, ConflictError, RateLimitError } from "@/lib/errors";

function prismaError(code: string) {
  return new Prisma.PrismaClientKnownRequestError("boom", {
    code,
    clientVersion: "test",
  });
}

describe("mapError", () => {
  it("maps AppError", () => {
    expect(mapError(new AppError("X", "msg", 418, { a: 1 }))).toEqual({
      status: 418,
      code: "X",
      message: "msg",
      details: { a: 1 },
    });
  });

  it("maps RateLimitError to 429 with Retry-After", () => {
    const details = { limit: 5, window: "hour" as const, resetAt: "2026-01-01T00:00:00.000Z" };
    expect(mapError(new RateLimitError(42, details))).toMatchObject({
      status: 429,
      code: "RATE_LIMITED",
      details,
      headers: { "Retry-After": "42" },
    });
    expect(mapError(new ConflictError()).headers).toBeUndefined();
  });

  it("maps ConflictError to 409", () => {
    expect(mapError(new ConflictError("nope"))).toMatchObject({
      status: 409,
      code: "CONFLICT",
      message: "nope",
    });
  });

  it("maps ZodError to 400 with field details", () => {
    const result = z.object({ a: z.string() }).safeParse({});
    if (result.success) throw new Error("expected failure");
    const mapped = mapError(result.error);
    expect(mapped.status).toBe(400);
    expect(mapped.code).toBe("VALIDATION_ERROR");
    expect(mapped.details).toEqual([{ field: "a", message: expect.any(String) }]);
  });

  it("maps P2002 to 409 CONFLICT", () => {
    expect(mapError(prismaError("P2002"))).toEqual({
      status: 409,
      code: "CONFLICT",
      message: "Resource already exists.",
    });
  });

  it("maps P2025 to 404 NOT_FOUND", () => {
    expect(mapError(prismaError("P2025"))).toMatchObject({
      status: 404,
      code: "NOT_FOUND",
    });
  });

  it("maps other Prisma codes and unknown errors to 500", () => {
    expect(mapError(prismaError("P9999")).status).toBe(500);
    expect(mapError(new Error("x"))).toMatchObject({
      status: 500,
      code: "INTERNAL_SERVER_ERROR",
    });
    expect(mapError("string")).toMatchObject({ status: 500 });
  });
});

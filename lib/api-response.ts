import { NextResponse } from "next/server";
import { mapError } from "./error-mapping";

export function ok<T>(data: T, status = 200) {
  return NextResponse.json({ success: true, data }, { status });
}

export function fail(error: unknown) {
  const { status, code, message, details, headers } = mapError(error);

  if (status === 500) {
    console.error("Unhandled error:", error);
  }

  return NextResponse.json(
    { success: false, error: { code, message, details } },
    { status, headers }
  );
}

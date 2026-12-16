/**
 * Client IP as set by the platform's proxy (Vercel sets x-forwarded-for / x-real-ip).
 * Route handlers have no socket address; outside a trusted proxy these headers can be spoofed.
 */
export function getClientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || headers.get("x-real-ip")?.trim() || "unknown";
}

import { describe, it, expect } from "vitest";
import { getClientIp } from "@/lib/client-ip";

const ip = (headers: Record<string, string>) => getClientIp(new Headers(headers));

describe("getClientIp", () => {
  it("uses the first x-forwarded-for entry", () => {
    expect(ip({ "x-forwarded-for": " 203.0.113.7 , 10.0.0.1" })).toBe("203.0.113.7");
  });

  it("falls back to x-real-ip, then to 'unknown'", () => {
    expect(ip({ "x-real-ip": "198.51.100.2" })).toBe("198.51.100.2");
    expect(ip({ "x-forwarded-for": "", "x-real-ip": "198.51.100.2" })).toBe("198.51.100.2");
    expect(ip({})).toBe("unknown");
  });
});

import { describe, it, expect } from "vitest";
import { readJson } from "@/lib/read-json";
import { AppError } from "@/lib/errors";

describe("readJson", () => {
  it("returns parsed body", async () => {
    const req = new Request("http://x", { method: "POST", body: '{"a":1}' });
    await expect(readJson(req)).resolves.toEqual({ a: 1 });
  });

  it("throws 400 INVALID_JSON on malformed body", async () => {
    const req = new Request("http://x", { method: "POST", body: "{nope" });
    const err = await readJson(req).catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ code: "INVALID_JSON", statusCode: 400 });
  });

  it("throws 400 INVALID_JSON on empty body", async () => {
    const req = new Request("http://x", { method: "POST" });
    await expect(readJson(req)).rejects.toMatchObject({ code: "INVALID_JSON" });
  });

  it("throws 413 PAYLOAD_TOO_LARGE when Content-Length is over 64 KB", async () => {
    const req = new Request("http://x", { method: "POST", body: "{}", headers: { "content-length": "65537" } });
    await expect(readJson(req)).rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE", statusCode: 413 });
  });

  it("throws 413 when the body itself is over 64 KB, in bytes rather than characters", async () => {
    const big = JSON.stringify({ a: "x".repeat(64 * 1024) });
    await expect(readJson(new Request("http://x", { method: "POST", body: big }))).rejects.toMatchObject({
      code: "PAYLOAD_TOO_LARGE",
    });
    const multibyte = JSON.stringify({ a: "é".repeat(33 * 1024) }); // ~33K chars, ~66 KB
    await expect(readJson(new Request("http://x", { method: "POST", body: multibyte }))).rejects.toMatchObject({
      code: "PAYLOAD_TOO_LARGE",
    });
  });
});

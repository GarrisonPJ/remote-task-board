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
});

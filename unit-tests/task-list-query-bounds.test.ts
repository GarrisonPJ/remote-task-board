import { describe, expect, it } from "vitest";
import { listTasksQuerySchema } from "@/schemas/task.schema";

describe("listTasksQuerySchema bounds", () => {
  it("rejects a page above 10000", () => {
    expect(listTasksQuerySchema.safeParse({ page: "10001" }).success).toBe(false);
    expect(listTasksQuerySchema.safeParse({ page: "10000" }).success).toBe(true);
  });

  it("rejects a search query longer than 200 characters", () => {
    expect(listTasksQuerySchema.safeParse({ q: "a".repeat(201) }).success).toBe(false);
    expect(listTasksQuerySchema.safeParse({ q: "a".repeat(200) }).success).toBe(true);
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    task: { findUnique: vi.fn(), update: vi.fn() },
    activityLog: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

import { updateTaskStatus } from "@/services/task.service";

function taskRow(status: string) {
  return {
    id: "t1",
    projectId: "p1",
    status,
    assigneeId: "u1",
    project: { workspace: { members: [{ role: "OWNER" }] } },
  };
}

describe("updateTaskStatus race", () => {
  beforeEach(() => vi.clearAllMocks());

  it("throws 409 ConflictError when the conditional update matches no row", async () => {
    prismaMock.task.findUnique.mockResolvedValue(taskRow("TODO"));
    prismaMock.$transaction.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("not found", {
        code: "P2025",
        clientVersion: "test",
      })
    );

    await expect(
      updateTaskStatus("t1", { status: "IN_PROGRESS" }, "u1")
    ).rejects.toMatchObject({
      code: "CONFLICT",
      statusCode: 409,
      message: "Task status was changed by someone else. Refresh and try again.",
    });
  });

  it("throws NotFoundError when the task was deleted meanwhile", async () => {
    prismaMock.task.findUnique
      .mockResolvedValueOnce(taskRow("TODO"))
      .mockResolvedValueOnce(null);
    prismaMock.$transaction.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("not found", {
        code: "P2025",
        clientVersion: "test",
      })
    );

    await expect(
      updateTaskStatus("t1", { status: "IN_PROGRESS" }, "u1")
    ).rejects.toMatchObject({ code: "NOT_FOUND", statusCode: 404 });
  });

  it("rethrows unrelated errors unchanged", async () => {
    prismaMock.task.findUnique.mockResolvedValue(taskRow("TODO"));
    const boom = new Error("db down");
    prismaMock.$transaction.mockRejectedValue(boom);

    await expect(
      updateTaskStatus("t1", { status: "IN_PROGRESS" }, "u1")
    ).rejects.toBe(boom);
  });
});

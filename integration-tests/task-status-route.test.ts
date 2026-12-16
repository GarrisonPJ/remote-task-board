import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { createTask, createWorld } from "./helpers/factories";

let currentUserId = "";
vi.mock("@/lib/auth", () => ({
  requireUser: async () => ({ id: currentUserId }),
}));

import { PATCH } from "@/app/api/tasks/[taskId]/status/route";

type World = Awaited<ReturnType<typeof createWorld>>;

const call = (taskId: string, body: unknown) =>
  PATCH(
    new NextRequest(`http://localhost/api/tasks/${taskId}/status`, {
      method: "PATCH",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    }),
    { params: Promise.resolve({ taskId }) }
  );

const statusOf = async (id: string) =>
  (await prisma.task.findUniqueOrThrow({ where: { id } })).status;

describe("PATCH /api/tasks/:taskId/status expectedStatus (ADR 0003)", () => {
  let w: World;
  beforeEach(async () => {
    w = await createWorld();
    currentUserId = w.owner.id;
  });

  it("409 CONFLICT when expectedStatus is stale, and the status is unchanged", async () => {
    // The task already moved on to IN_PROGRESS; the caller still believes TODO.
    // IN_PROGRESS -> IN_REVIEW is legal, so without the guard this would silently apply.
    const t = await createTask(w.project.id, w.owner.id, { status: "IN_PROGRESS" });
    const res = await call(t.id, { status: "IN_REVIEW", expectedStatus: "TODO" });
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("CONFLICT");
    expect(await statusOf(t.id)).toBe("IN_PROGRESS");
  });

  it("200 and the status changes when expectedStatus matches", async () => {
    const t = await createTask(w.project.id, w.owner.id, { status: "TODO" });
    const res = await call(t.id, { status: "IN_PROGRESS", expectedStatus: "TODO" });
    expect(res.status).toBe(200);
    expect(await statusOf(t.id)).toBe("IN_PROGRESS");
  });

  it("without expectedStatus behaves as before", async () => {
    const t = await createTask(w.project.id, w.owner.id, { status: "TODO" });
    const bad = await call(t.id, { status: "DONE" });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.code).toBe("INVALID_TRANSITION");
    const ok = await call(t.id, { status: "IN_PROGRESS" });
    expect(ok.status).toBe(200);
  });
});

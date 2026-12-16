import { describe, it, expect, vi, beforeEach } from "vitest";
import { UnauthorizedError } from "@/lib/errors";

const requireUser = vi.fn();
const createTask = vi.fn();
const createTasks = vi.fn();
const updateTask = vi.fn();
const updateTaskStatus = vi.fn();
const deleteTask = vi.fn();
const getTaskById = vi.fn();
const redirect = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});
const createComment = vi.fn();
const revalidateApp = vi.fn();

vi.mock("@/lib/auth", () => ({ requireUser: () => requireUser() }));
vi.mock("@/lib/revalidate-app", () => ({ revalidateApp: () => revalidateApp() }));
vi.mock("@/services/task.service", () => ({
  createTask: (...a: unknown[]) => createTask(...a),
  createTasks: (...a: unknown[]) => createTasks(...a),
  updateTask: (...a: unknown[]) => updateTask(...a),
  updateTaskStatus: (...a: unknown[]) => updateTaskStatus(...a),
  deleteTask: (...a: unknown[]) => deleteTask(...a),
  getTaskById: (...a: unknown[]) => getTaskById(...a),
}));
vi.mock("next/navigation", () => ({ redirect: (u: string) => redirect(u) }));
vi.mock("@/services/comment.service", () => ({
  createComment: (...a: unknown[]) => createComment(...a),
}));

import {
  createTaskAction,
  createTasksAction,
  updateTaskAction,
  updateTaskStatusAction,
  updateTaskPriorityAction,
  deleteTaskAction,
} from "@/actions/task.actions";
import { createCommentAction } from "@/actions/comment.actions";

const session = { id: "user-from-session", name: "A", email: "a@test.com" };

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue(session);
});

describe("task actions", () => {
  it("reject unauthenticated callers before touching any service", async () => {
    requireUser.mockRejectedValue(new UnauthorizedError());

    const results = await Promise.all([
      createTaskAction({ projectId: "p", title: "t" }),
      updateTaskAction("t1", { title: "x" }),
      updateTaskStatusAction("t1", { status: "DONE" }),
      updateTaskPriorityAction("t1", { priority: "HIGH" }),
      deleteTaskAction("t1"),
      createCommentAction("t1", { content: "hi" }),
    ]);

    for (const r of results) {
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe("UNAUTHORIZED");
    }
    for (const fn of [createTask, updateTask, updateTaskStatus, deleteTask, createComment]) {
      expect(fn).not.toHaveBeenCalled();
    }
    expect(revalidateApp).not.toHaveBeenCalled();
  });

  it("take the actor id from the session, never from arguments", async () => {
    createTask.mockResolvedValue({ id: "t1" });
    // A forged creatorId/actorId in the payload must be dropped by the schema.
    await createTaskAction({
      projectId: "p1",
      title: "T",
      creatorId: "attacker",
      actorId: "attacker",
    } as never);

    expect(createTask).toHaveBeenCalledTimes(1);
    const [input, actorId] = createTask.mock.calls[0];
    expect(actorId).toBe("user-from-session");
    expect(input).not.toHaveProperty("creatorId");
    expect(input).not.toHaveProperty("actorId");
    expect(revalidateApp).toHaveBeenCalledTimes(1);
  });

  it("validate arguments and return VALIDATION_ERROR without calling the service", async () => {
    const bad = await updateTaskStatusAction("t1", { status: "NOPE" } as never);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.code).toBe("VALIDATION_ERROR");

    const badId = await deleteTaskAction("");
    expect(badId.ok).toBe(false);

    const badTitle = await createTaskAction({ projectId: "p", title: "" });
    expect(badTitle.ok).toBe(false);

    expect(updateTaskStatus).not.toHaveBeenCalled();
    expect(deleteTask).not.toHaveBeenCalled();
    expect(createTask).not.toHaveBeenCalled();
    expect(revalidateApp).not.toHaveBeenCalled();
  });

  it("status action forwards expectedStatus to the service as an option", async () => {
    updateTaskStatus.mockResolvedValue({ id: "t1" });
    await updateTaskStatusAction("t1", { status: "DONE", expectedStatus: "IN_REVIEW" });
    expect(updateTaskStatus).toHaveBeenCalledWith(
      "t1",
      { status: "DONE" },
      "user-from-session",
      { expectedStatus: "IN_REVIEW" }
    );
  });

  it("priority action only forwards the priority field", async () => {
    updateTask.mockResolvedValue({ id: "t1" });
    await updateTaskPriorityAction("t1", { priority: "HIGH", title: "sneaky" } as never);
    expect(updateTask).toHaveBeenCalledWith("t1", { priority: "HIGH" }, "user-from-session");
  });

  it("status and delete actions call services with the session user and revalidate", async () => {
    updateTaskStatus.mockResolvedValue({ id: "t1" });
    deleteTask.mockResolvedValue(undefined);

    expect(await updateTaskStatusAction("t1", { status: "DONE" })).toEqual({
      ok: true,
      data: { id: "t1" },
    });
    expect(updateTaskStatus).toHaveBeenCalledWith(
      "t1",
      { status: "DONE" },
      "user-from-session",
      { expectedStatus: undefined }
    );

    getTaskById.mockResolvedValue({ task: { projectId: "p9" } });
    // On success the action redirects (server-computed target) instead of returning.
    await expect(deleteTaskAction("t1")).rejects.toThrow("NEXT_REDIRECT:/projects/p9");
    expect(deleteTask).toHaveBeenCalledWith("t1", "user-from-session");
    expect(revalidateApp).toHaveBeenCalledTimes(2);
  });

  it("comment action validates content and uses the session user", async () => {
    createComment.mockResolvedValue({ id: "c1" });
    const empty = await createCommentAction("t1", { content: "" });
    expect(empty.ok).toBe(false);
    expect(createComment).not.toHaveBeenCalled();

    await createCommentAction("t1", { content: "hello" });
    expect(createComment).toHaveBeenCalledWith("t1", "hello", "user-from-session");
  });

  it("surface service errors as ActionResult failures, not exceptions", async () => {
    updateTaskStatus.mockRejectedValue(new Error("db exploded"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await updateTaskStatusAction("t1", { status: "DONE" });
    spy.mockRestore();
    expect(r).toMatchObject({ ok: false, error: { code: "INTERNAL_SERVER_ERROR" } });
  });
});

describe("createTasksAction", () => {
  const draft = { title: "T" };
  const nine = Array.from({ length: 9 }, (_, i) => ({ title: `t${i}` }));

  it("rejects unauthenticated callers", async () => {
    requireUser.mockRejectedValue(new UnauthorizedError());
    const r = await createTasksAction({ projectId: "p", tasks: [draft] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("UNAUTHORIZED");
    expect(createTasks).not.toHaveBeenCalled();
  });

  it.each([
    ["empty projectId", { projectId: "", tasks: [draft] }],
    ["0 tasks", { projectId: "p", tasks: [] }],
    ["9 tasks", { projectId: "p", tasks: nine }],
    ["title > 120", { projectId: "p", tasks: [{ title: "x".repeat(121) }] }],
    ["empty title", { projectId: "p", tasks: [{ title: "" }] }],
  ])("returns VALIDATION_ERROR for %s", async (_n, input) => {
    const r = await createTasksAction(input as never);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("VALIDATION_ERROR");
    expect(createTasks).not.toHaveBeenCalled();
    expect(revalidateApp).not.toHaveBeenCalled();
  });

  it("uses the session user, strips unknown fields, passes assigneeId, and revalidates", async () => {
    createTasks.mockResolvedValue([{ id: "a" }]);
    const r = await createTasksAction({
      projectId: "p1",
      tasks: [{ title: "T", creatorId: "attacker", assigneeId: "x" } as never],
    });
    expect(r).toEqual({ ok: true, data: [{ id: "a" }] });
    expect(createTasks).toHaveBeenCalledWith("user-from-session", "p1", [
      { title: "T", priority: "MEDIUM", assigneeId: "x" },
    ]);
    expect(revalidateApp).toHaveBeenCalledTimes(1);
  });
});

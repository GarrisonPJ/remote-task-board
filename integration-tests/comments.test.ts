import { describe, it, expect, beforeAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { mapError } from "@/lib/error-mapping";
import * as comments from "@/services/comment.service";
import * as tasks from "@/services/task.service";
import { createTask, createWorld, expectRejection } from "./helpers/factories";

type World = Awaited<ReturnType<typeof createWorld>>;

// NOTE: comment.service has no update/delete operation; comments only disappear
// when their task is deleted (FK cascade).
describe("comments", () => {
  let w: World;
  let taskId: string;
  beforeAll(async () => {
    w = await createWorld();
    taskId = (await createTask(w.project.id, w.owner.id)).id;
  });

  it("OWNER and MEMBER can comment; the author is the actor", async () => {
    const a = await comments.createComment(taskId, "from owner", w.owner.id);
    const b = await comments.createComment(taskId, "from member", w.member.id);
    expect(a.user.id).toBe(w.owner.id);
    expect(b.user).toMatchObject({ id: w.member.id, email: w.member.email });
    expect(b.taskId).toBe(taskId);
  });

  it("VIEWER cannot comment (403) and nothing is written", async () => {
    const err = await expectRejection(comments.createComment(taskId, "nope", w.viewer.id));
    expect(mapError(err)).toMatchObject({ status: 403, code: "FORBIDDEN" });
    expect(await prisma.comment.count({ where: { taskId, content: "nope" } })).toBe(0);
  });

  it("VIEWER can read comments, newest first, with authors", async () => {
    const t = await createTask(w.project.id, w.owner.id);
    const first = await comments.createComment(t.id, "first", w.owner.id);
    const second = await comments.createComment(t.id, "second", w.member.id);
    await prisma.comment.update({ where: { id: first.id }, data: { createdAt: new Date("2030-01-01T00:00:00Z") } });
    await prisma.comment.update({ where: { id: second.id }, data: { createdAt: new Date("2030-01-02T00:00:00Z") } });
    const list = await comments.listComments(t.id, w.viewer.id);
    expect(list.map((c) => c.content)).toEqual(["second", "first"]);
    expect(list.map((c) => c.user.id)).toEqual([w.member.id, w.owner.id]);
  });

  it("comments are per task", async () => {
    const t = await createTask(w.project.id, w.owner.id);
    expect(await comments.listComments(t.id, w.owner.id)).toEqual([]);
  });

  it("unknown task is 404", async () => {
    const err = await expectRejection(comments.listComments("missing", w.owner.id));
    expect(mapError(err).status).toBe(404);
    expect(mapError(await expectRejection(comments.createComment("missing", "x", w.owner.id))).status).toBe(404);
  });

  it("deleting the task cascades its comments", async () => {
    const t = await createTask(w.project.id, w.owner.id);
    await comments.createComment(t.id, "bye", w.owner.id);
    await tasks.deleteTask(t.id, w.owner.id);
    expect(await prisma.comment.count({ where: { taskId: t.id } })).toBe(0);
  });
});

import { describe, it, expect, beforeAll } from "vitest";
import { listTasks } from "@/services/task.service";
import { createTask, createWorld, listQuery } from "./helpers/factories";

type World = Awaited<ReturnType<typeof createWorld>>;

describe("listTasks (filters, pagination, ordering)", () => {
  let w: World;
  const ids: Record<string, string> = {};
  const base = Date.parse("2026-01-01T00:00:00Z");
  const at = (i: number) => new Date(base + i * 60_000);

  beforeAll(async () => {
    w = await createWorld();
    const mk = async (key: string, i: number, o: Parameters<typeof createTask>[2]) => {
      ids[key] = (await createTask(w.project.id, w.owner.id, { createdAt: at(i), ...o })).id;
    };
    await mk("t0", 0, { title: "Alpha report", status: "TODO", priority: "LOW" });
    await mk("t1", 1, { title: "beta REPORT", status: "IN_PROGRESS", priority: "HIGH", assigneeId: w.member.id });
    await mk("t2", 2, { title: "Gamma", status: "IN_PROGRESS", priority: "LOW", assigneeId: w.owner.id });
    await mk("t3", 3, { title: "Delta", status: "DONE", priority: "URGENT" });
    await mk("t4", 4, { title: "Epsilon", status: "TODO", priority: "MEDIUM" });
    // Noise in a workspace the viewer does not belong to.
    await createTask(w.otherProject.id, w.outsider.id, { title: "Alpha report foreign" });
  });

  const run = (o: Parameters<typeof listQuery>[0]) =>
    listTasks(listQuery({ projectId: w.project.id, ...o }), w.viewer.id);
  const titles = async (o: Parameters<typeof listQuery>[0]) => (await run(o)).items.map((t) => t.title);

  it("orders by createdAt descending", async () => {
    expect(await titles({})).toEqual(["Epsilon", "Delta", "Gamma", "beta REPORT", "Alpha report"]);
  });

  it("breaks createdAt ties by id ascending", async () => {
    const t = await createWorld();
    const same = new Date("2027-01-01T00:00:00Z");
    const x = await createTask(t.project.id, t.owner.id, { createdAt: same });
    const y = await createTask(t.project.id, t.owner.id, { createdAt: same });
    const z = await createTask(t.project.id, t.owner.id, { createdAt: same });
    const res = await listTasks(listQuery({ projectId: t.project.id }), t.owner.id);
    expect(res.items.map((i) => i.id)).toEqual([x.id, y.id, z.id].sort());
  });

  it("filters by status", async () => {
    expect(await titles({ status: "IN_PROGRESS" })).toEqual(["Gamma", "beta REPORT"]);
  });

  it("filters by priority", async () => {
    expect((await titles({ priority: "LOW" })).sort()).toEqual(["Alpha report", "Gamma"]);
  });

  it("filters by assignee", async () => {
    expect(await titles({ assigneeId: w.member.id })).toEqual(["beta REPORT"]);
  });

  it("searches titles case-insensitively", async () => {
    expect(await titles({ q: "report" })).toEqual(["beta REPORT", "Alpha report"]);
  });

  it("combines filters with AND", async () => {
    expect(await titles({ status: "IN_PROGRESS", priority: "LOW" })).toEqual(["Gamma"]);
    expect(await titles({ status: "DONE", q: "alpha" })).toEqual([]);
  });

  it("filters by workspaceId and ignores other workspaces", async () => {
    const res = await listTasks(listQuery({ workspaceId: w.workspace.id, q: "alpha" }), w.owner.id);
    expect(res.items.map((t) => t.title)).toEqual(["Alpha report"]);
  });

  it("a user in the other workspace only sees theirs", async () => {
    const res = await listTasks(listQuery({ q: "alpha" }), w.outsider.id);
    expect(res.items.map((t) => t.title)).toEqual(["Alpha report foreign"]);
  });

  it("paginates by page with accurate meta", async () => {
    const p1 = await run({ pageSize: 2, page: 1 });
    const p2 = await run({ pageSize: 2, page: 2 });
    const p3 = await run({ pageSize: 2, page: 3 });
    const p4 = await run({ pageSize: 2, page: 4 });
    expect(p1.items.map((t) => t.title)).toEqual(["Epsilon", "Delta"]);
    expect(p2.items.map((t) => t.title)).toEqual(["Gamma", "beta REPORT"]);
    expect(p3.items.map((t) => t.title)).toEqual(["Alpha report"]);
    expect(p4.items).toEqual([]);
    expect(p1.meta).toEqual({ page: 1, pageSize: 2, total: 5, totalPages: 3 });
    expect(p1.nextCursor).toBe(p1.items[1].id);
    expect(p3.nextCursor).toBeNull();
  });

  it("page meta is exact on a filtered set", async () => {
    const res = await run({ status: "TODO", pageSize: 1, page: 2 });
    expect(res.items.map((t) => t.title)).toEqual(["Alpha report"]);
    expect(res.meta).toEqual({ page: 2, pageSize: 1, total: 2, totalPages: 2 });
    expect(res.nextCursor).toBeNull();
  });

  it("walks the full set with cursors without gaps or duplicates", async () => {
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 10; i++) {
      const res = await run({ pageSize: 2, cursor, q: "a" }); // matches most titles
      seen.push(...res.items.map((t) => t.id));
      if (!res.nextCursor) break;
      cursor = res.nextCursor;
    }
    const all = await run({ pageSize: 100, q: "a" });
    expect(seen).toEqual(all.items.map((t) => t.id));
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("includes assignee details and ISO dates in the DTO", async () => {
    const t = (await run({ assigneeId: w.member.id })).items[0];
    expect(t.assignee).toMatchObject({ id: w.member.id, email: w.member.email });
    expect(t.createdAt).toBe(at(1).toISOString());
    expect(t.id).toBe(ids.t1);
  });
});

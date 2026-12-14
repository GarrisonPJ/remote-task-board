import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { prisma } from "@/lib/prisma";
import { createMcpServer, type McpAccess } from "@/lib/mcp/server";
import { createTask, createWorld } from "./helpers/factories";

type World = Awaited<ReturnType<typeof createWorld>>;

const READ_TOOLS = ["get_task", "list_projects", "list_recent_activity", "list_tasks", "list_workspaces"];
const WRITE_TOOLS = ["add_comment", "change_task_status", "create_task", "update_task"];

const clients: Client[] = [];
async function connect(userId: string, access: McpAccess): Promise<Client> {
  const server = createMcpServer({ userId, access });
  const client = new Client({ name: "test", version: "0.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  clients.push(client);
  return client;
}
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
});

// Loosely typed on purpose: tests index into structuredContent freely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ToolResult = { isError?: boolean; content: Array<{ type: string; text?: string }>; structuredContent?: any };
const call = async (c: Client, name: string, args: Record<string, unknown> = {}) =>
  (await c.callTool({ name, arguments: args })) as unknown as ToolResult;
const text = (r: ToolResult) => r.content.map((x) => x.text ?? "").join("\n");

describe("MCP tools", () => {
  let w: World;
  beforeEach(async () => {
    w = await createWorld();
  });

  it("tools/list: READ_ONLY exposes 5 read tools, READ_WRITE 9", async () => {
    const ro = await connect(w.owner.id, "READ_ONLY");
    expect((await ro.listTools()).tools.map((t) => t.name).sort()).toEqual(READ_TOOLS);
    const rw = await connect(w.owner.id, "READ_WRITE");
    const tools = (await rw.listTools()).tools;
    expect(tools.map((t) => t.name).sort()).toEqual([...READ_TOOLS, ...WRITE_TOOLS].sort());
    for (const t of tools) {
      expect(t.title).toBeTruthy();
      expect(t.description).toBeTruthy();
      expect(t.outputSchema).toBeTruthy();
      expect(t.annotations).toBeDefined();
    }
    expect(ro.getInstructions()).toContain("list_workspaces");
  });

  it("read tools: happy paths with structured content", async () => {
    const t1 = await createTask(w.project.id, w.owner.id, { title: "Alpha", assigneeId: w.member.id });
    await createTask(w.project.id, w.owner.id, { title: "Beta", priority: "HIGH" });
    await prisma.comment.create({ data: { taskId: t1.id, userId: w.member.id, content: "hello" } });
    await prisma.activityLog.create({
      data: { taskId: t1.id, projectId: w.project.id, actorId: w.owner.id, action: "CREATED", toStatus: "TODO" },
    });
    const c = await connect(w.owner.id, "READ_ONLY");

    const ws = await call(c, "list_workspaces");
    expect(ws.structuredContent.workspaces).toEqual([{ id: w.workspace.id, name: w.workspace.name, role: "OWNER" }]);

    const pr = await call(c, "list_projects", { workspaceId: w.workspace.id });
    expect(pr.structuredContent.projects.map((p: { id: string }) => p.id)).toEqual([w.project.id]);

    const all = await call(c, "list_tasks", { projectId: w.project.id });
    expect(all.structuredContent.total).toBe(2);
    expect(all.structuredContent.pageSize).toBe(20);
    const filtered = await call(c, "list_tasks", { projectId: w.project.id, priority: "HIGH", search: "bet" });
    expect(filtered.structuredContent.tasks.map((t: { title: string }) => t.title)).toEqual(["Beta"]);
    const assigned = await call(c, "list_tasks", { projectId: w.project.id, assigneeId: w.member.id });
    expect(assigned.structuredContent.tasks).toHaveLength(1);
    expect(assigned.structuredContent.tasks[0].assignee).toEqual({ id: w.member.id, name: w.member.name });

    const g = await call(c, "get_task", { taskId: t1.id });
    expect(g.structuredContent.task.title).toBe("Alpha");
    expect(g.structuredContent.role).toBe("OWNER");
    expect(g.structuredContent.comments).toHaveLength(1);
    expect(g.structuredContent.comments[0].author).toEqual({ id: w.member.id, name: w.member.name });

    const act = await call(c, "list_recent_activity", { workspaceId: w.workspace.id, limit: 5 });
    expect(act.structuredContent.activity).toHaveLength(1);
    expect(act.structuredContent.activity[0].action).toBe("CREATED");
  });

  it("write tools: happy paths", async () => {
    const c = await connect(w.owner.id, "READ_WRITE");
    const created = await call(c, "create_task", {
      projectId: w.project.id,
      title: "New one",
      priority: "LOW",
      dueDate: "2030-01-02",
      assigneeId: w.member.id,
    });
    expect(created.isError).toBeFalsy();
    const task = created.structuredContent.task;
    expect(task).toMatchObject({ title: "New one", status: "TODO", priority: "LOW", creatorId: w.owner.id });
    expect(task.dueDate).toContain("2030-01-02");

    const updated = await call(c, "update_task", { taskId: task.id, title: "Renamed", description: null, priority: "URGENT" });
    expect(updated.structuredContent.task).toMatchObject({ title: "Renamed", priority: "URGENT" });
    const empty = await call(c, "update_task", { taskId: task.id });
    expect(empty.isError).toBe(true);
    expect(text(empty)).toMatch(/^VALIDATION_ERROR:/);

    const moved = await call(c, "change_task_status", { taskId: task.id, status: "IN_PROGRESS", expectedStatus: "TODO" });
    expect(moved.structuredContent.task.status).toBe("IN_PROGRESS");
    expect(await prisma.activityLog.count({ where: { taskId: task.id, action: "STATUS_CHANGED" } })).toBe(1);

    const cm = await call(c, "add_comment", { taskId: task.id, content: "via mcp" });
    expect(cm.structuredContent.comment).toMatchObject({ content: "via mcp", author: { id: w.owner.id } });
    expect(await prisma.comment.count({ where: { taskId: task.id } })).toBe(1);
  });

  it("tenant isolation: an outsider gets NOT_FOUND and nothing is written", async () => {
    const t = await createTask(w.project.id, w.owner.id);
    const c = await connect(w.outsider.id, "READ_WRITE");
    const before = { tasks: await prisma.task.count(), logs: await prisma.activityLog.count(), comments: await prisma.comment.count() };

    const attempts: Array<[string, Record<string, unknown>]> = [
      ["list_projects", { workspaceId: w.workspace.id }],
      ["list_tasks", { projectId: w.project.id }],
      ["get_task", { taskId: t.id }],
      ["list_recent_activity", { workspaceId: w.workspace.id }],
      ["create_task", { projectId: w.project.id, title: "x" }],
      ["update_task", { taskId: t.id, title: "x" }],
      ["change_task_status", { taskId: t.id, status: "IN_PROGRESS" }],
      ["add_comment", { taskId: t.id, content: "x" }],
    ];
    for (const [name, args] of attempts) {
      const r = await call(c, name, args);
      expect(r.isError, name).toBe(true);
      expect(text(r), name).toMatch(/^NOT_FOUND:/);
    }
    expect({ tasks: await prisma.task.count(), logs: await prisma.activityLog.count(), comments: await prisma.comment.count() }).toEqual(before);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: t.id } })).title).toBe(t.title);

    const ws = await call(c, "list_workspaces");
    expect(ws.structuredContent.workspaces.map((x: { id: string }) => x.id)).toEqual([w.otherWorkspace.id]);
  });

  it("effective permission = token access ∩ role: VIEWER with READ_WRITE cannot write", async () => {
    const t = await createTask(w.project.id, w.owner.id);
    const c = await connect(w.viewer.id, "READ_WRITE");
    for (const [name, args] of [
      ["create_task", { projectId: w.project.id, title: "nope" }],
      ["add_comment", { taskId: t.id, content: "nope" }],
      ["update_task", { taskId: t.id, title: "nope" }],
      ["change_task_status", { taskId: t.id, status: "IN_PROGRESS" }],
    ] as const) {
      const r = await call(c, name, args as Record<string, unknown>);
      expect(r.isError, name).toBe(true);
      expect(text(r), name).toMatch(/^FORBIDDEN:/);
    }
    expect(await prisma.task.count({ where: { projectId: w.project.id } })).toBe(1);
    // reads still work
    expect((await call(c, "get_task", { taskId: t.id })).isError).toBeFalsy();
  });

  it("READ_ONLY token cannot call write tools even by name", async () => {
    const c = await connect(w.owner.id, "READ_ONLY");
    const r = await call(c, "create_task", { projectId: w.project.id, title: "nope" });
    expect(r.isError).toBe(true);
    expect(await prisma.task.count({ where: { projectId: w.project.id } })).toBe(0);
  });

  it("change_task_status with a stale expectedStatus: CONFLICT with current status, nothing written", async () => {
    const t = await createTask(w.project.id, w.owner.id, { status: "IN_PROGRESS" });
    const c = await connect(w.owner.id, "READ_WRITE");
    const r = await call(c, "change_task_status", { taskId: t.id, status: "IN_REVIEW", expectedStatus: "TODO" });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/^CONFLICT:/);
    expect(text(r)).toContain("IN_PROGRESS");
    expect(await prisma.activityLog.count({ where: { taskId: t.id } })).toBe(0);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("IN_PROGRESS");

    const ok = await call(c, "change_task_status", { taskId: t.id, status: "IN_REVIEW", expectedStatus: "IN_PROGRESS" });
    expect(ok.structuredContent.task.status).toBe("IN_REVIEW");
  });

  it("maps invalid transitions and non-owner activity access to coded errors", async () => {
    const t = await createTask(w.project.id, w.owner.id);
    const c = await connect(w.owner.id, "READ_WRITE");
    const r = await call(c, "change_task_status", { taskId: t.id, status: "DONE" });
    expect(text(r)).toMatch(/^INVALID_TRANSITION:/);
    const m = await connect(w.member.id, "READ_ONLY");
    expect(text(await call(m, "list_recent_activity", { workspaceId: w.workspace.id }))).toMatch(/^FORBIDDEN:/);
  });

  it("rejects bad arguments (pageSize > 50, missing ids)", async () => {
    const c = await connect(w.owner.id, "READ_ONLY");
    const big = await call(c, "list_tasks", { projectId: w.project.id, pageSize: 51 });
    expect(big.isError).toBe(true);
    expect(text(big)).toMatch(/pageSize|too_big|50/i);
    expect((await call(c, "list_tasks", { projectId: w.project.id, pageSize: 50 })).isError).toBeFalsy();
    expect((await call(c, "list_projects", {})).isError).toBe(true);
    expect((await call(c, "list_recent_activity", { workspaceId: w.workspace.id, limit: 51 })).isError).toBe(true);
  });

  it("DTOs never contain password hashes, token data, or other users' e-mail addresses", async () => {
    const t = await createTask(w.project.id, w.owner.id, { assigneeId: w.member.id });
    await prisma.comment.create({ data: { taskId: t.id, userId: w.member.id, content: "hi" } });
    await prisma.activityLog.create({
      data: { taskId: t.id, projectId: w.project.id, actorId: w.member.id, action: "UPDATED" },
    });
    const c = await connect(w.owner.id, "READ_WRITE");
    const outputs = [
      await call(c, "list_workspaces"),
      await call(c, "list_projects", { workspaceId: w.workspace.id }),
      await call(c, "list_tasks", { projectId: w.project.id }),
      await call(c, "get_task", { taskId: t.id }),
      await call(c, "list_recent_activity", { workspaceId: w.workspace.id }),
      await call(c, "add_comment", { taskId: t.id, content: "again" }),
      await call(c, "update_task", { taskId: t.id, title: "t2" }),
    ];
    const serialized = JSON.stringify(outputs);
    expect(serialized).not.toMatch(/passwordHash|tokenHash|not-a-real-hash/);
    for (const u of [w.owner, w.member, w.viewer, w.outsider]) expect(serialized).not.toContain(u.email);
    expect(serialized).not.toMatch(/"email"/);
  });
});

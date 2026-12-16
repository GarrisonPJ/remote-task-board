import { beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { createTask, createWorld } from "./helpers/factories";

// Route-level authorization matrix: every HTTP handler under app/api (auth and mcp excluded, see below)
// is called directly and must answer 401 / 404 / 403 exactly as the services define it.

let currentUserId = "";
vi.mock("@/lib/auth", async () => {
  const { UnauthorizedError } = await import("@/lib/errors");
  return {
    requireUser: async () => {
      if (!currentUserId) throw new UnauthorizedError();
      return { id: currentUserId };
    },
  };
});

type World = Awaited<ReturnType<typeof createWorld>>;
type Fixture = World & { taskId: string; viewerMemberId: string };
type Handler = (req: NextRequest, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
type Method = (typeof METHODS)[number];

const modules = import.meta.glob<Record<string, unknown>>("../app/api/**/route.ts", { eager: true });
const routeOf = (file: string) => file.replace("../app/api/", "").replace(/\/?route\.ts$/, "");

// Not covered here on purpose: they have dedicated tests (they authenticate differently or are public).
const EXCLUDED_PREFIXES = [
  "auth", // login / register / logout / me: public or cookie-setting endpoints
  "mcp", // Bearer-token auth, not sessions: mcp-route.test.ts
];

type Row = {
  route: string; // path under /api, [param] segments as in the file system
  method: Method;
  note?: string; // distinguishes several rows for one route + method
  query?: (f: Fixture) => string;
  params?: (f: Fixture) => Record<string, string>;
  body?: (f: Fixture) => unknown; // must pass schema validation so the service's authorization decides
  /** Status for a user who belongs to a different workspace: 404 for targeted resources, 200 when the
   *  route only lists what the caller may see (then the response must not contain our data). */
  outsider: 404 | 200 | null; // null: no target workspace (POST /api/workspaces creates one)
  /** 403 expected for a VIEWER (every mutating method that needs workspace membership). */
  viewer?: 403;
  /** 403 expected for a MEMBER where the operation is OWNER-only (or needs ownership of the resource). */
  member?: 403;
};

const wsParams = (f: Fixture) => ({ workspaceId: f.workspace.id });
const taskParams = (f: Fixture) => ({ taskId: f.taskId });
const projectParams = (f: Fixture) => ({ projectId: f.project.id });

const ROWS: Row[] = [
  { route: "activity", method: "GET", outsider: 200 },

  { route: "projects", method: "GET", query: (f) => `?workspaceId=${f.workspace.id}`, outsider: 404 },
  { route: "projects", method: "POST", body: (f) => ({ workspaceId: f.workspace.id, name: "P" }), outsider: 404, viewer: 403 },
  { route: "projects/[projectId]", method: "GET", params: projectParams, outsider: 404 },
  { route: "projects/[projectId]", method: "PATCH", params: projectParams, body: () => ({ name: "P2" }), outsider: 404, viewer: 403 },
  { route: "projects/[projectId]", method: "DELETE", params: projectParams, outsider: 404, viewer: 403, member: 403 },

  { route: "tasks", method: "GET", query: (f) => `?projectId=${f.project.id}`, outsider: 200 },
  { route: "tasks", method: "POST", body: (f) => ({ projectId: f.project.id, title: "T" }), outsider: 404, viewer: 403 },
  { route: "tasks/[taskId]", method: "GET", params: taskParams, outsider: 404 },
  { route: "tasks/[taskId]", method: "PATCH", params: taskParams, body: () => ({ title: "T2" }), outsider: 404, viewer: 403 },
  { route: "tasks/[taskId]", method: "PATCH", note: "(priority)", params: taskParams, body: () => ({ priority: "HIGH" }), outsider: 404, viewer: 403, member: 403 },
  { route: "tasks/[taskId]", method: "DELETE", params: taskParams, outsider: 404, viewer: 403, member: 403 }, // the task was created by the owner
  { route: "tasks/[taskId]/status", method: "PATCH", params: taskParams, body: () => ({ status: "IN_PROGRESS" }), outsider: 404, viewer: 403, member: 403 }, // member is not the assignee
  { route: "tasks/[taskId]/comments", method: "GET", params: taskParams, outsider: 404 },
  { route: "tasks/[taskId]/comments", method: "POST", params: taskParams, body: () => ({ content: "hi" }), outsider: 404, viewer: 403 },

  { route: "ai/draft-tasks", method: "POST", body: (f) => ({ projectId: f.project.id, text: "do things" }), outsider: 404, viewer: 403 },

  { route: "workspaces", method: "GET", outsider: 200 },
  { route: "workspaces", method: "POST", body: () => ({ name: "W" }), outsider: null }, // any signed-in user may create a workspace
  { route: "workspaces/[workspaceId]", method: "GET", params: wsParams, outsider: 404 },
  { route: "workspaces/[workspaceId]", method: "PATCH", params: wsParams, body: () => ({ name: "W2" }), outsider: 404, viewer: 403, member: 403 },
  { route: "workspaces/[workspaceId]", method: "DELETE", params: wsParams, outsider: 404, viewer: 403, member: 403 },
  { route: "workspaces/[workspaceId]/members", method: "GET", params: wsParams, outsider: 404 },
  { route: "workspaces/[workspaceId]/members", method: "POST", params: wsParams, body: () => ({ email: "nobody@example.test" }), outsider: 404, viewer: 403, member: 403 },
  {
    route: "workspaces/[workspaceId]/members/[memberId]",
    method: "PATCH",
    params: (f) => ({ workspaceId: f.workspace.id, memberId: f.viewerMemberId }),
    body: () => ({ role: "MEMBER" }),
    outsider: 404,
    viewer: 403,
    member: 403,
  },
  {
    route: "workspaces/[workspaceId]/members/[memberId]",
    method: "DELETE",
    params: (f) => ({ workspaceId: f.workspace.id, memberId: f.viewerMemberId }),
    outsider: 404,
    viewer: 403,
    member: 403,
  },
];

const label = (r: Row) => `${r.method} /api/${r.route}${r.note ? ` ${r.note}` : ""}`;

describe("route authorization matrix", () => {
  let f: Fixture;
  beforeAll(async () => {
    const w = await createWorld();
    const task = await createTask(w.project.id, w.owner.id);
    const viewerMember = await prisma.workspaceMember.findFirstOrThrow({ where: { workspaceId: w.workspace.id, userId: w.viewer.id } });
    f = { ...w, taskId: task.id, viewerMemberId: viewerMember.id };
  });

  // Every case below is a denial, so nothing is written and one shared fixture is enough.
  async function call(row: Row, userId: string): Promise<Response> {
    currentUserId = userId;
    const handler = modules[`../app/api/${row.route}/route.ts`]![row.method] as Handler;
    const body = row.body?.(f);
    const req = new NextRequest(`http://localhost/api/${row.route}${row.query?.(f) ?? ""}`, {
      method: row.method,
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
    });
    return handler(req, { params: Promise.resolve(row.params?.(f) ?? {}) });
  }

  const cases = ROWS.flatMap((row) => {
    const out: [string, Row, "none" | "outsider" | "viewer" | "member", number][] = [[label(row), row, "none", 401]];
    if (row.outsider !== null) out.push([label(row), row, "outsider", row.outsider]);
    if (row.viewer) out.push([label(row), row, "viewer", row.viewer]);
    if (row.member) out.push([label(row), row, "member", row.member]);
    return out;
  });

  it.each(cases)("%s as %s -> %i", async (_label, row, who, status) => {
    const res = await call(row, who === "none" ? "" : who === "outsider" ? f.outsider.id : f[who].id);
    expect(res.status).toBe(status);
    if (status === 200) {
      // A listing for a stranger must be filtered, not leak the other tenant's rows.
      const text = await res.text();
      for (const secret of [f.workspace.id, f.project.id, f.taskId]) expect(text).not.toContain(secret);
    }
  });

  it("every mutating method except workspace creation rejects VIEWERs", () => {
    const missing = ROWS.filter((r) => r.method !== "GET" && r.outsider !== null && !r.viewer).map(label);
    expect(missing).toEqual([]);
  });
});

describe("route authorization coverage guard", () => {
  const covered = new Set(ROWS.map((r) => `${r.method} ${r.route}`));
  const exported = Object.entries(modules)
    .map(([file, mod]) => ({ route: routeOf(file), mod }))
    .filter(({ route }) => !EXCLUDED_PREFIXES.some((p) => route === p || route.startsWith(`${p}/`)))
    .flatMap(({ route, mod }) => METHODS.filter((m) => typeof mod[m] === "function").map((m) => `${m} ${route}`));

  it("finds the route handlers", () => {
    expect(exported.length).toBeGreaterThan(0);
  });

  it("has a matrix row for every exported handler (add one when you add a route)", () => {
    expect(exported.filter((h) => !covered.has(h))).toEqual([]);
  });

  it("has no row for a handler that no longer exists", () => {
    expect([...covered].filter((h) => !exported.includes(h))).toEqual([]);
  });
});

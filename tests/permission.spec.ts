import { test, expect, type TestWorkspace } from "./fixtures";

type CreateUser = (prefix?: string) => Promise<import("./fixtures").TestUser>;

/** Registers a fresh user and adds them to the owner's workspace with the given role. */
async function addMember(
  createUser: CreateUser,
  ws: TestWorkspace,
  prefix: string,
  role: "MEMBER" | "VIEWER",
) {
  const member = await createUser(prefix);
  const addRes = await ws.user.request.post(`/api/workspaces/${ws.workspaceId}/members`, {
    data: { email: member.email, role },
  });
  expect(addRes.status()).toBe(201);
  return member;
}

test("member cannot delete another user's task", async ({ createUser, ownerWorkspace, createTask }) => {
  const taskId = await createTask(ownerWorkspace.user.request, ownerWorkspace.projectId, "Task to protect");
  const bob = await addMember(createUser, ownerWorkspace, "bob", "MEMBER");

  // bob attempts to delete the owner's task
  const deleteRes = await bob.request.delete(`/api/tasks/${taskId}`);
  expect(deleteRes.status()).toBe(403);
});

test("viewer cannot create task", async ({ createUser, ownerWorkspace }) => {
  const viewer = await addMember(createUser, ownerWorkspace, "viewer", "VIEWER");

  // viewer tries to create a task — VIEWER permission blocks with 403
  const taskRes = await viewer.request.post("/api/tasks", {
    data: { projectId: ownerWorkspace.projectId, title: "Should be rejected" },
  });
  expect(taskRes.status()).toBe(403);
});

test("OWNER can delete any task regardless of creator", async ({ createUser, ownerWorkspace, createTask }) => {
  const bob = await addMember(createUser, ownerWorkspace, "bob", "MEMBER");

  // bob (MEMBER) creates a task via his own context
  const taskId = await createTask(bob.request, ownerWorkspace.projectId, "Bob's task");

  // owner deletes bob's task — OWNER can delete any task
  const deleteRes = await ownerWorkspace.user.request.delete(`/api/tasks/${taskId}`);
  expect(deleteRes.status()).toBe(200);
});

test("invalid page param does not return 500", async ({ ownerWorkspace }) => {
  const res = await ownerWorkspace.user.request.get("/api/tasks?page=-1");
  expect(res.status()).not.toBe(500);
});

test("very large page returns empty list", async ({ ownerWorkspace }) => {
  // The largest allowed page (10000, the same cap as MCP) past the end is an empty list...
  const res = await ownerWorkspace.user.request.get("/api/tasks?page=10000");
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body.data.items.length).toBe(0);

  // ...and a page above the cap is a validation error, not a 500.
  const overCap = await ownerWorkspace.user.request.get("/api/tasks?page=99999");
  expect(overCap.status()).toBe(400);
});

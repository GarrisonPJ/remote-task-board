import { test, expect, uniqueEmail } from "./fixtures";

test.describe("Authorization", () => {
  const PROTECTED_ENDPOINTS: { url: string; method: string }[] = [
    { url: "/api/workspaces", method: "GET" },
    { url: "/api/workspaces", method: "POST" },
    { url: "/api/projects", method: "GET" },
    { url: "/api/projects", method: "POST" },
    { url: "/api/tasks", method: "GET" },
    { url: "/api/tasks", method: "POST" },
  ];

  test("unauthenticated user gets 401 on protected endpoints", async ({ request }) => {
    for (const { url, method } of PROTECTED_ENDPOINTS) {
      const res = await request.fetch(url, { method });
      expect(res.status(), `${method} ${url} should return 401`).toBe(401);
    }
  });

  test("non-member gets 404 on workspace-scoped resource", async ({ browser }, testInfo) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const reqA = ctxA.request;
    const reqB = ctxB.request;

    // User A registers and creates a workspace
    const emailA = uniqueEmail("user-a", testInfo.workerIndex);
    const regA = await reqA.post("/api/auth/register", {
      data: { name: "User A", email: emailA, password: "password123" },
    });
    expect(regA.status()).toBe(201);

    const loginA = await reqA.post("/api/auth/login", {
      data: { email: emailA, password: "password123" },
    });
    expect(loginA.status()).toBe(200);

    const wsRes = await reqA.post("/api/workspaces", {
      data: { name: "A's Workspace" },
    });
    expect(wsRes.status()).toBe(201);
    const wsId = (await wsRes.json()).data.id;

    // User B registers (independent user, no access to A's workspace)
    const emailB = uniqueEmail("user-b", testInfo.workerIndex);
    const regB = await reqB.post("/api/auth/register", {
      data: { name: "User B", email: emailB, password: "password123" },
    });
    expect(regB.status()).toBe(201);

    const loginB = await reqB.post("/api/auth/login", {
      data: { email: emailB, password: "password123" },
    });
    expect(loginB.status()).toBe(200);

    // User B tries to access User A's workspace — should get 404 (not 403)
    const wsGetRes = await reqB.get(`/api/workspaces/${wsId}`);
    expect(wsGetRes.status()).toBe(404);

    const projListRes = await reqB.get(`/api/projects?workspaceId=${wsId}`);
    expect(projListRes.status()).toBe(404);

    await ctxA.close();
    await ctxB.close();
  });

  test("member cannot delete another user's task", async ({ createUser, ownerWorkspace, createTask }) => {
    // owner creates a task in their own workspace
    const taskId = await createTask(ownerWorkspace.user.request, ownerWorkspace.projectId, "Task to protect");

    // bob (MEMBER) is added to the workspace
    const bob = await createUser("bob");
    const addRes = await ownerWorkspace.user.request.post(
      `/api/workspaces/${ownerWorkspace.workspaceId}/members`,
      { data: { email: bob.email, role: "MEMBER" } },
    );
    expect(addRes.status()).toBe(201);

    // bob tries to delete the owner's task — should be forbidden
    const deleteRes = await bob.request.delete(`/api/tasks/${taskId}`);
    expect(deleteRes.status()).toBe(403);
  });
});

test.describe("Input Validation", () => {
  test("empty task title returns 400", async ({ ownerWorkspace }) => {
    // POST with empty title should fail validation
    const res = await ownerWorkspace.user.request.post("/api/tasks", {
      data: { projectId: ownerWorkspace.projectId, title: "" },
    });
    expect(res.status()).toBe(400);

    const body = await res.json();
    expect(body.error.code).toBe("VALIDATION_ERROR");
  });

  test("invalid task status returns 400", async ({ ownerWorkspace, createTask }) => {
    const { user, projectId } = ownerWorkspace;
    const taskId = await createTask(user.request, projectId, "Valid task");

    // PATCH with invalid status enum value
    const res = await user.request.patch(`/api/tasks/${taskId}/status`, {
      data: { status: "INVALID_STATUS" },
    });
    expect(res.status()).toBe(400);
  });

  test("register with invalid email format returns 400", async ({ request }) => {
    const res = await request.post("/api/auth/register", {
      data: { name: "Bad", email: "not-an-email", password: "password123" },
    });
    expect(res.status()).toBe(400);

    const body = await res.json();
    expect(body.error.code).toBe("VALIDATION_ERROR");
  });
});

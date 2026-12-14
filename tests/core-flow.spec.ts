import { test, expect, loginViaUi, uniqueEmail } from "./fixtures";

test("user can register and be redirected to dashboard", async ({ page }, testInfo) => {
  const email = uniqueEmail("test", testInfo.workerIndex);

  await page.goto("/register");
  await page.getByLabel("Name").fill("Test User");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page).toHaveURL(/dashboard/);
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
});

test("user can login with seed account", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("alice@test.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Login" }).click();

  await expect(page).toHaveURL(/dashboard/);
  await expect(page.getByText("Welcome back, Alice (Owner WS1)", { exact: true })).toBeVisible();
});

test("full creation flow: workspace → project → task", async ({ page }, testInfo) => {
  // register a fresh user
  const email = uniqueEmail("flow", testInfo.workerIndex);
  await page.goto("/register");
  await page.getByLabel("Name").fill("Flow Tester");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/dashboard/);

  // create workspace via API
  const wsRes = await page.request.post("/api/workspaces", {
    data: { name: "Test Workspace" },
  });
  expect(wsRes.status()).toBe(201);

  // create project
  const wsBody = await wsRes.json();
  const wsId = wsBody.data.id;

  const projRes = await page.request.post("/api/projects", {
    data: { workspaceId: wsId, name: "Test Project" },
  });
  expect(projRes.status()).toBe(201);

  // create task
  const projBody = await projRes.json();
  const projId = projBody.data.id;

  const taskRes = await page.request.post("/api/tasks", {
    data: { projectId: projId, title: "Test Task" },
  });
  expect(taskRes.status()).toBe(201);

  // verify task appears in the list
  const listRes = await page.request.get(`/api/tasks?projectId=${projId}`);
  expect(listRes.status()).toBe(200);
  const listBody = await listRes.json();
  expect(listBody.data.items.length).toBeGreaterThanOrEqual(1);
});

test("user can change task status", async ({ page, ownerWorkspace, createTask }) => {
  // login through the UI as a fresh user who owns its own workspace + project
  await loginViaUi(page, ownerWorkspace.user.email);

  // create a task (TODO), then change status
  const taskId = await createTask(page.request, ownerWorkspace.projectId, "Status test");

  const res = await page.request.patch(`/api/tasks/${taskId}/status`, {
    data: { status: "IN_PROGRESS" },
  });
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body.data.status).toBe("IN_PROGRESS");
});

test("user can logout and is redirected to login", async ({ page, createUser }) => {
  // login with a fresh account
  const user = await createUser("logout");
  await loginViaUi(page, user.email);

  // click logout button in sidebar
  await page.getByRole("button", { name: "Logout" }).click();

  // should be redirected to login
  await expect(page).toHaveURL(/login/);

  // verify dashboard is no longer accessible
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/login/);
});

test("task with empty title is rejected", async ({ ownerWorkspace }) => {
  const { user, projectId } = ownerWorkspace;

  // empty title should be rejected
  const res = await user.request.post("/api/tasks", {
    data: { projectId, title: "" },
  });
  expect(res.status()).toBe(400);
});

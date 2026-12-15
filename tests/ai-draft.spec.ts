import { test, expect, loginViaUi } from "./fixtures";

test("AI drafts stream in, can be edited/deselected, and are created in one batch", async ({
  page,
  ownerWorkspace,
}) => {
  await loginViaUi(page, ownerWorkspace.user.email);
  await page.goto(`/projects/${ownerWorkspace.projectId}`);

  await page.getByRole("button", { name: "AI Create" }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Describe your tasks")
    .fill("Write release notes; Update pricing page urgent; Email beta users");
  await dialog.getByRole("button", { name: "Draft tasks" }).click();

  // Review step: three editable drafts (the stream has finished once titles are inputs).
  const titles = dialog.getByRole("textbox", { name: /^Title \d$/ });
  await expect(titles).toHaveCount(3);
  await expect(titles.nth(0)).toHaveValue("Write release notes");
  await expect(titles.nth(1)).toHaveValue("Update pricing page urgent");
  await expect(titles.nth(2)).toHaveValue("Email beta users");
  await expect(dialog.getByRole("button", { name: "Stop" })).toHaveCount(0);

  await titles.nth(0).fill("Write the release notes");
  await dialog.getByRole("checkbox", { name: "Include task 3" }).uncheck();
  await expect(dialog.getByRole("button", { name: "Create 2 tasks" })).toBeEnabled();
  await dialog.getByRole("button", { name: "Create 2 tasks" }).click();

  await expect(page.getByText("Created 2 tasks")).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Write the release notes")).toBeVisible();
  await expect(page.getByText("Update pricing page urgent")).toBeVisible();
  await expect(page.getByText("Email beta users")).toHaveCount(0);
});

test("Back keeps the text and an empty selection disables create", async ({ page, ownerWorkspace }) => {
  await loginViaUi(page, ownerWorkspace.user.email);
  await page.goto(`/projects/${ownerWorkspace.projectId}`);
  await page.getByRole("button", { name: "AI Create" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Describe your tasks").fill("Only one task");
  await dialog.getByLabel("Describe your tasks").press("Control+Enter");

  await expect(dialog.getByRole("textbox", { name: "Title 1" })).toHaveValue("Only one task");
  await dialog.getByRole("checkbox", { name: "Include task 1" }).uncheck();
  await expect(dialog.getByRole("button", { name: "Create 0 tasks" })).toBeDisabled();

  await dialog.getByRole("button", { name: "Back" }).click();
  await expect(dialog.getByLabel("Describe your tasks")).toHaveValue("Only one task");
});

test("viewers do not get the AI button", async ({ page, createUser, ownerWorkspace }) => {
  const viewer = await createUser("viewer");
  const res = await ownerWorkspace.user.request.post(
    `/api/workspaces/${ownerWorkspace.workspaceId}/members`,
    { data: { email: viewer.email, role: "VIEWER" } },
  );
  expect(res.status()).toBe(201);

  await loginViaUi(page, viewer.email);
  await page.goto(`/projects/${ownerWorkspace.projectId}`);
  await expect(page.getByRole("heading", { name: "Test Project" })).toBeVisible();
  await expect(page.getByRole("button", { name: "AI Create" })).toHaveCount(0);

  // And the API refuses them directly.
  const api = await viewer.request.post("/api/ai/draft-tasks", {
    data: { projectId: ownerWorkspace.projectId, text: "anything" },
  });
  expect(api.status()).toBe(403);
});

test("assignee named in the request is preselected and saved on the created task", async ({
  page,
  createUser,
  ownerWorkspace,
}) => {
  const teammate = await createUser("zelda");
  const add = await ownerWorkspace.user.request.post(
    `/api/workspaces/${ownerWorkspace.workspaceId}/members`,
    { data: { email: teammate.email, role: "MEMBER" } },
  );
  expect(add.status()).toBe(201);

  await loginViaUi(page, ownerWorkspace.user.email);
  await page.goto(`/projects/${ownerWorkspace.projectId}`);
  await page.getByRole("button", { name: "AI Create" }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Describe your tasks")
    .fill("Write launch blog post, assign to zelda; Fix flaky deploy");
  await dialog.getByRole("button", { name: "Draft tasks" }).click();

  await expect(dialog.getByRole("textbox", { name: /^Title \d$/ })).toHaveCount(2);
  await expect(dialog.getByRole("combobox", { name: "Assignee 1" })).toContainText(teammate.name);
  await expect(dialog.getByRole("combobox", { name: "Assignee 2" })).toContainText("Unassigned");

  await dialog.getByRole("button", { name: "Create 2 tasks" }).click();
  await expect(page.getByText("Created 2 tasks")).toBeVisible();
  const row = page.getByRole("link", { name: /Write launch blog post/ });
  await expect(row).toBeVisible();
  await row.click();
  await expect(page.getByText(teammate.name).first()).toBeVisible();
});

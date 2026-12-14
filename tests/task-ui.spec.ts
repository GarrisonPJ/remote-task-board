import { test, expect, uniqueEmail } from "./fixtures";
import type { Page } from "@playwright/test";

/** Records (in the browser) whether an error/not-found UI is ever rendered, even briefly. */
async function watchForErrorFlash(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __errorFlash?: boolean };
    w.__errorFlash = false;
    new MutationObserver(() => {
      const t = document.body.innerText;
      if (/Something went wrong|Page Not Found|This page could not be found/i.test(t)) {
        w.__errorFlash = true;
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
}

async function expectNoErrorFlash(page: Page) {
  expect(await page.evaluate(() => (window as unknown as { __errorFlash?: boolean }).__errorFlash)).toBe(false);
}

/**
 * Browser-driven flows for the Server Component pages and Server Actions
 * (create / status / priority / comment / edit / delete, URL-driven filters).
 * Uses a fresh user so it never shares state with the seeded accounts.
 */
test("task lifecycle through the UI (Server Actions)", async ({ page }, testInfo) => {
  const email = uniqueEmail("ui", testInfo.workerIndex);
  const reg = await page.request.post("/api/auth/register", {
    data: { name: "UI Tester", email, password: "password123" },
  });
  expect(reg.status()).toBe(201);

  const ws = await (
    await page.request.post("/api/workspaces", { data: { name: "UI WS" } })
  ).json();
  const proj = await (
    await page.request.post("/api/projects", {
      data: { workspaceId: ws.data.id, name: "UI Project" },
    })
  ).json();
  const projectUrl = `/projects/${proj.data.id}`;

  // Create via the dialog (createTaskAction)
  await page.goto(projectUrl);
  await page.getByRole("button", { name: "+ New Task" }).click();
  await page.getByPlaceholder("Enter task title").fill("Ship server actions");
  await page.getByRole("button", { name: "Create Task" }).click();
  await expect(page.getByText("Task created!")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Ship server actions")).toBeVisible();

  // Open detail, change status (optimistic + updateTaskStatusAction)
  await page.getByText("Ship server actions").first().click();
  await expect(page).toHaveURL(/\/tasks\//);
  const taskId = page.url().split("/tasks/")[1];
  await page.getByRole("button", { name: "In Progress" }).click();
  // The revalidated page must be applied WITHOUT a reload (badge + next-step buttons),
  // and the change must be persisted (checked through the REST API).
  await expect(page.locator("[data-slot=badge]", { hasText: "In Progress" })).toBeVisible();
  await expect(page.getByRole("button", { name: "In Review" })).toBeEnabled();
  await expect
    .poll(async () => (await (await page.request.get(`/api/tasks/${taskId}`)).json()).data.status)
    .toBe("IN_PROGRESS");

  // Priority (owner)
  await page.getByRole("button", { name: "URGENT" }).click();
  await expect(page.getByText("Priority updated")).toBeVisible();
  await expect(page.locator("[data-slot=badge]", { hasText: "URGENT" })).toBeVisible();

  // Comment (createCommentAction + server-rendered list)
  await page.getByPlaceholder("Write a comment...").fill("First server comment");
  await page.getByRole("button", { name: "Post" }).click();
  await expect(page.getByText("Comment posted")).toBeVisible();
  await expect(page.getByText("First server comment")).toBeVisible();

  // Edit (updateTaskAction)
  await page.getByRole("button", { name: "Edit" }).click();
  const titleInput = page.getByPlaceholder("Enter task title");
  await titleInput.fill("Renamed by action");
  await page.getByRole("button", { name: "Update Task" }).click();
  await expect(page.getByText("Task updated!")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Renamed by action" })).toBeVisible();

  // Delete (deleteTaskAction) then land on the project page
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await watchForErrorFlash(page);
  await page.getByRole("button", { name: "Delete Task" }).click();
  await expect(page).toHaveURL(new RegExp(`${projectUrl}(\\?deleted=task)?$`));
  await expect(page.getByText("Task deleted!")).toBeVisible();
  await expectNoErrorFlash(page);
  await expect(page.getByText("Renamed by action")).toHaveCount(0);
});

test("tasks page filters are URL-driven and the search input re-syncs", async ({ page }, testInfo) => {
  const email = uniqueEmail("flt", testInfo.workerIndex);
  await page.request.post("/api/auth/register", {
    data: { name: "Filter Tester", email, password: "password123" },
  });
  const ws = await (
    await page.request.post("/api/workspaces", { data: { name: "Filter WS" } })
  ).json();
  const proj = await (
    await page.request.post("/api/projects", {
      data: { workspaceId: ws.data.id, name: "Filter Project" },
    })
  ).json();
  for (const title of ["Alpha needle", "Beta haystack"]) {
    await page.request.post("/api/tasks", {
      data: { projectId: proj.data.id, title },
    });
  }

  await page.goto("/tasks");
  await expect(page.getByText("2 tasks found")).toBeVisible();

  const search = page.getByPlaceholder("Search tasks...");
  await search.fill("needle");
  await expect(page).toHaveURL(/q=needle/);
  await expect(page.getByText("1 task found")).toBeVisible();

  // "clear all filters" is not shown with results; navigate back instead
  await page.goBack();
  await expect(search).toHaveValue("");
  await expect(page.getByText("2 tasks found")).toBeVisible();

  // No results -> empty state with clear link -> input re-syncs to empty
  await search.fill("zzz-nothing");
  await expect(page.getByText("No tasks found")).toBeVisible();
  await page.getByRole("link", { name: "clear all filters" }).click();
  await expect(search).toHaveValue("");
  await expect(page.getByText("2 tasks found")).toBeVisible();
});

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
 * Browser-driven flows for workspace/project/member Server Actions.
 * Everything runs in a dedicated workspace owned by a fresh user, and every
 * assertion is made WITHOUT reloading the page (revalidated server props).
 */
test("workspace, project and member management through the UI", async ({ page, request }, testInfo) => {
  const ownerEmail = uniqueEmail("ws-owner", testInfo.workerIndex);
  const guestEmail = uniqueEmail("ws-guest", testInfo.workerIndex);

  // Guest account (separate cookie jar) so the owner can add it by email.
  const guestReg = await request.post("/api/auth/register", {
    data: { name: "WS Guest", email: guestEmail, password: "password123" },
  });
  expect(guestReg.status()).toBe(201);

  const reg = await page.request.post("/api/auth/register", {
    data: { name: "WS Owner", email: ownerEmail, password: "password123" },
  });
  expect(reg.status()).toBe(201);

  // Create a workspace through the sidebar dialog (createWorkspaceAction)
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "New Workspace" }).first().click();
  await page.getByPlaceholder("Workspace name").fill("Actions WS");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByText("Workspace created!")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: /Actions WS/ }).click();
  await expect(page).toHaveURL(/\/workspaces\//);
  const workspaceUrl = page.url();

  // Create a project (createProjectAction) and see it without reload
  await page.getByRole("button", { name: "+ New Project" }).click();
  await page.getByPlaceholder("Project name").fill("Actions Project");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByText("Project created!")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Actions Project")).toBeVisible();

  // Add a member (addMemberAction)
  await page.getByPlaceholder("Email address").fill(guestEmail);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Member added!")).toBeVisible();
  const guestRow = page.getByRole("listitem").filter({ hasText: guestEmail });
  await expect(guestRow).toBeVisible();
  await expect(guestRow.getByRole("combobox")).toContainText("Member");

  // Change role (updateMemberRoleAction)
  await guestRow.getByRole("combobox").click();
  await page.getByRole("option", { name: "Viewer" }).click();
  await expect(page.getByText("Role updated")).toBeVisible();
  await expect(guestRow.getByRole("combobox")).toContainText("Viewer");

  // Remove the member (removeMemberAction)
  page.once("dialog", (d) => d.accept());
  await guestRow.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("Member removed")).toBeVisible();
  await expect(page.getByText(guestEmail)).toHaveCount(0);

  // Delete the project (deleteProjectAction) -> back on the workspace, project gone
  await page.getByText("Actions Project").click();
  await expect(page).toHaveURL(/\/projects\//);
  await page.getByRole("button", { name: "Delete Project" }).click();
  await watchForErrorFlash(page);
  await page.getByRole("button", { name: "Delete Project" }).last().click();
  await expect(page).toHaveURL(new RegExp(`${workspaceUrl}(\\?deleted=project)?$`));
  await expect(page.getByText("Project deleted!")).toBeVisible();
  await expectNoErrorFlash(page);
  await expect(page.getByText("Actions Project")).toHaveCount(0);
  await expect(page.getByText("No projects yet.")).toBeVisible();

  // Delete the workspace (deleteWorkspaceAction) -> dashboard without it
  await page.getByRole("button", { name: "Delete Workspace" }).click();
  await watchForErrorFlash(page);
  await page.getByRole("button", { name: "Delete Workspace" }).last().click();
  await expect(page).toHaveURL(/\/dashboard(\?deleted=workspace)?$/);
  await expect(page.getByText("Workspace deleted!")).toBeVisible();
  await expectNoErrorFlash(page);
  await expect(page.getByRole("link", { name: /Actions WS/ })).toHaveCount(0);
});

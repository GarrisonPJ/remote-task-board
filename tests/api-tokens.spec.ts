import { test, expect, loginViaUi } from "./fixtures";

test("create a read-only token, see it once, then revoke it", async ({ page, createUser }) => {
  const user = await createUser("tokens");
  await loginViaUi(page, user.email);

  await page.goto("/settings/tokens");
  await expect(page.getByRole("heading", { name: "API tokens" })).toBeVisible();

  await page.getByLabel("Token name").fill("e2e laptop");
  await page.getByRole("combobox", { name: "Access" }).click();
  await page.getByRole("option", { name: "Read only" }).click();
  await page.getByRole("button", { name: "Create token" }).click();

  const reveal = page.getByRole("region", { name: "New API token" });
  await expect(reveal.getByText("You won't see this again")).toBeVisible();
  const token = (await reveal.getByTestId("new-token").innerText()).trim();
  expect(token).toMatch(/^rtb_/);
  const command = await reveal.getByTestId("claude-command").innerText();
  expect(command).toContain(
    `claude mcp add --transport http remote-task-board http://localhost:3000/api/mcp --header "Authorization: Bearer ${token}"`
  );

  const row = page.getByTestId("token-row").filter({ hasText: "e2e laptop" });
  await expect(row).toContainText(token.slice(0, 12));
  await expect(row).toContainText("Read only");
  await expect(row).toContainText("Active");
  await expect(row).not.toContainText(token);

  // Closing the reveal removes the plaintext
  await reveal.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText(token)).toHaveCount(0);

  // Reload: still not shown, row remains
  await page.reload();
  await expect(page.getByText(token)).toHaveCount(0);
  const rowAfter = page.getByTestId("token-row").filter({ hasText: "e2e laptop" });
  await expect(rowAfter).toContainText(token.slice(0, 12));
  await expect(rowAfter).toContainText("Active");

  // Revoke with confirmation
  await rowAfter.getByRole("button", { name: "Revoke token e2e laptop" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revoke token" }).click();
  await expect(rowAfter).toContainText("Revoked");
  await expect(rowAfter.getByRole("button", { name: /Revoke token/ })).toHaveCount(0);
});

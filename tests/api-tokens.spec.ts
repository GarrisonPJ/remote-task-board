import { test, expect, loginViaUi } from "./fixtures";

test("create a read-only token, see it once, then revoke it", async ({ page, createUser, playwright, baseURL }) => {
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

  // The token works against the MCP endpoint (and nothing else grants access there)
  const mcp = await playwright.request.newContext({ baseURL });
  const rpc = (id: number, method: string, params: unknown, auth = true) =>
    mcp.post("/api/mcp", {
      data: { jsonrpc: "2.0", id, method, params },
      headers: {
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-06-18",
        ...(auth ? { authorization: `Bearer ${token}` } : {}),
      },
    });
  const init = {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "e2e", version: "0" },
  };
  const initRes = await rpc(1, "initialize", init);
  expect(initRes.status()).toBe(200);
  const listRes = await rpc(2, "tools/list", {});
  expect(listRes.status()).toBe(200);
  const names = (await listRes.json()).result.tools.map((t: { name: string }) => t.name);
  expect(names).toContain("list_workspaces");
  expect(names).not.toContain("create_task");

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

  // After revoking, the token is rejected
  const revoked = await rpc(3, "tools/list", {});
  expect(revoked.status()).toBe(401);
  expect(revoked.headers()["www-authenticate"]).toContain("Bearer");
  await mcp.dispose();
});

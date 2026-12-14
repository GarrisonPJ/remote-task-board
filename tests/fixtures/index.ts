import { test as base, expect, type APIRequestContext, type Page } from "@playwright/test";

export const PASSWORD = "password123";

let counter = 0;

/** Globally unique email (worker index + timestamp + counter + random) so parallel tests never collide. */
export function uniqueEmail(prefix: string, workerIndex = 0): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-w${workerIndex}-${Date.now()}-${counter++}-${rand}@example.com`;
}

export interface TestUser {
  email: string;
  name: string;
  /** Cookie-isolated request context, authenticated as this user (via the real register route). */
  request: APIRequestContext;
}

export interface TestWorkspace {
  user: TestUser;
  workspaceId: string;
  projectId: string;
}

type Fixtures = {
  /** Factory: registers a brand-new user in its own cookie jar. Contexts are disposed after the test. */
  createUser: (prefix?: string) => Promise<TestUser>;
  /** A fresh user who owns a fresh workspace containing one project. */
  ownerWorkspace: TestWorkspace;
  /** Create a task as the given user. Returns the task id. */
  createTask: (req: APIRequestContext, projectId: string, title: string) => Promise<string>;
};

export const test = base.extend<Fixtures>({
  createUser: async ({ playwright }, run, testInfo) => {
    const contexts: APIRequestContext[] = [];
    await run(async (prefix = "user") => {
      const baseURL = testInfo.project.use.baseURL;
      const request = await playwright.request.newContext({ baseURL });
      contexts.push(request);
      const email = uniqueEmail(prefix, testInfo.workerIndex);
      const name = `${prefix} user`;
      const res = await request.post("/api/auth/register", {
        data: { name, email, password: PASSWORD },
      });
      expect(res.status(), "register fresh user").toBe(201);
      return { email, name, request };
    });
    await Promise.all(contexts.map((c) => c.dispose()));
  },

  ownerWorkspace: async ({ createUser }, run) => {
    const user = await createUser("owner");
    const wsRes = await user.request.post("/api/workspaces", { data: { name: "Test WS" } });
    expect(wsRes.status()).toBe(201);
    const workspaceId = (await wsRes.json()).data.id as string;
    const projRes = await user.request.post("/api/projects", {
      data: { workspaceId, name: "Test Project" },
    });
    expect(projRes.status()).toBe(201);
    const projectId = (await projRes.json()).data.id as string;
    await run({ user, workspaceId, projectId });
  },

  createTask: async ({}, run) => {
    await run(async (req, projectId, title) => {
      const res = await req.post("/api/tasks", { data: { projectId, title } });
      expect(res.status(), "create task").toBe(201);
      return (await res.json()).data.id as string;
    });
  },
});

/** Log in through the real login form. */
export async function loginViaUi(page: Page, email: string, password = PASSWORD) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Login" }).click();
  await expect(page).toHaveURL(/dashboard/);
}

export { expect };

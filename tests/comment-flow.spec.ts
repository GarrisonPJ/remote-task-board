import { test, expect } from "./fixtures";

test.describe("Comment flow", () => {
  test("user can create and view comments on a task", async ({ ownerWorkspace, createTask }) => {
    const { user, projectId } = ownerWorkspace;
    const request = user.request;

    // create a task
    const taskId = await createTask(request, projectId, "Comment test task");

    // add two comments
    const comment1Res = await request.post(`/api/tasks/${taskId}/comments`, {
      data: { content: "First comment" },
    });
    expect(comment1Res.status()).toBe(201);

    const comment2Res = await request.post(`/api/tasks/${taskId}/comments`, {
      data: { content: "Second comment" },
    });
    expect(comment2Res.status()).toBe(201);

    // list comments and verify both appear
    const listRes = await request.get(`/api/tasks/${taskId}/comments`);
    expect(listRes.status()).toBe(200);
    const listBody = await listRes.json();
    const contents = listBody.data.map((c: { content: string }) => c.content);
    expect(contents).toContain("First comment");
    expect(contents).toContain("Second comment");
  });

  test("empty comment content is rejected", async ({ ownerWorkspace, createTask }) => {
    const { user, projectId } = ownerWorkspace;
    const taskId = await createTask(user.request, projectId, "Empty comment test");

    const res = await user.request.post(`/api/tasks/${taskId}/comments`, {
      data: { content: "" },
    });
    expect(res.status()).toBe(400);
  });

  test("unauthenticated user cannot list comments", async ({ request }) => {
    const res = await request.get("/api/tasks/some-task-id/comments");
    expect(res.status()).toBe(401);
  });
});

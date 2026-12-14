import { test, expect } from "./fixtures";

const FLOW = ["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE"] as const;

test("task can flow through all valid statuses", async ({ ownerWorkspace, createTask }) => {
  const { user, projectId } = ownerWorkspace;
  const request = user.request;

  const taskId = await createTask(request, projectId, "Status flow test");

  // step through valid transitions
  for (const status of FLOW.slice(1)) {
    const res = await request.patch(`/api/tasks/${taskId}/status`, {
      data: { status },
    });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.data.status).toBe(status);
  }
});

test("cannot transition DONE directly to TODO", async ({ ownerWorkspace, createTask }) => {
  const { user, projectId } = ownerWorkspace;
  const request = user.request;

  // create task and advance to DONE
  const taskId = await createTask(request, projectId, "Illegal transition test");

  await request.patch(`/api/tasks/${taskId}/status`, {
    data: { status: "IN_PROGRESS" },
  });
  await request.patch(`/api/tasks/${taskId}/status`, {
    data: { status: "IN_REVIEW" },
  });
  const doneRes = await request.patch(`/api/tasks/${taskId}/status`, {
    data: { status: "DONE" },
  });
  expect(doneRes.status()).toBe(200);

  // attempt DONE → TODO (invalid)
  const illegalRes = await request.patch(`/api/tasks/${taskId}/status`, {
    data: { status: "TODO" },
  });
  expect(illegalRes.status()).toBe(400);
  const body = await illegalRes.json();
  expect(body.error.code).toBe("INVALID_TRANSITION");
});

test("canceled task can be reopened", async ({ ownerWorkspace, createTask }) => {
  const { user, projectId } = ownerWorkspace;
  const request = user.request;

  const taskId = await createTask(request, projectId, "Cancel and reopen");

  // TODO → CANCELED
  const cancelRes = await request.patch(`/api/tasks/${taskId}/status`, {
    data: { status: "CANCELED" },
  });
  expect(cancelRes.status()).toBe(200);
  expect((await cancelRes.json()).data.status).toBe("CANCELED");

  // CANCELED → TODO
  const reopenRes = await request.patch(`/api/tasks/${taskId}/status`, {
    data: { status: "TODO" },
  });
  expect(reopenRes.status()).toBe(200);
  expect((await reopenRes.json()).data.status).toBe("TODO");
});

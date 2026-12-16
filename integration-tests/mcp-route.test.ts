import { describe, it, expect, beforeEach, vi } from "vitest";
import * as apiTokenService from "@/services/api-token.service";
import { prisma } from "@/lib/prisma";
import { DELETE, GET, POST } from "@/app/api/mcp/route";
import { createApiToken, revokeApiToken } from "@/services/api-token.service";
import { createSession, createWorld } from "./helpers/factories";

type World = Awaited<ReturnType<typeof createWorld>>;
const URL_ = "http://localhost:3000/api/mcp";
const PROTOCOL = "2025-06-18";

function rpc(body: unknown, headers: Record<string, string> = {}, token?: string) {
  return new Request(URL_, {
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
  });
}
const initialize = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "t", version: "0" } },
};

describe("POST /api/mcp", () => {
  let w: World;
  let token: string;
  let tokenId: string;
  beforeEach(async () => {
    w = await createWorld();
    const created = await createApiToken(w.owner.id, { name: "t", access: "READ_ONLY", expiresInDays: 7 });
    token = created.token;
    tokenId = created.record.id;
  });

  const expect401 = (res: Response) => {
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe('Bearer realm="remote-task-board"');
  };

  it("401 without Authorization", async () => {
    expect401(await POST(rpc(initialize)));
  });

  it("401 with only a valid session cookie", async () => {
    const s = await createSession(w.owner.id, new Date(Date.now() + 3_600_000));
    expect401(await POST(rpc(initialize, { cookie: `session=${s.token}; sessionId=${s.token}; session_id=${s.token}` })));
  });

  it("401 for malformed, unknown, revoked and expired tokens", async () => {
    expect401(await POST(rpc(initialize, {}, "rtb_nope")));
    expect401(await POST(rpc(initialize, { authorization: "Basic abc" })));
    const expired = await createApiToken(w.owner.id, { name: "old", access: "READ_ONLY", expiresInDays: 7 }, new Date(Date.now() - 30 * 86_400_000));
    expect401(await POST(rpc(initialize, {}, expired.token)));
    await revokeApiToken(w.owner.id, tokenId);
    expect401(await POST(rpc(initialize, {}, token)));
  });

  it("403 for a foreign Origin, even with a valid token; same origin is accepted", async () => {
    expect((await POST(rpc(initialize, { origin: "https://evil.example" }, token))).status).toBe(403);
    expect((await POST(rpc(initialize, { origin: "http://localhost:3000" }, token))).status).toBe(200);
  });

  it("initialize -> tools/list -> tools/call over JSON-RPC", async () => {
    const init = await POST(rpc(initialize, {}, token));
    expect(init.status).toBe(200);
    expect(init.headers.get("content-type")).toContain("application/json");
    expect(init.headers.get("mcp-session-id")).toBeNull();
    const initBody = await init.json();
    expect(initBody.result.serverInfo.name).toBe("remote-task-board");
    expect(initBody.result.instructions).toContain("workspaces");

    const h = { "mcp-protocol-version": PROTOCOL };
    const list = await POST(rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }, h, token));
    expect(list.status).toBe(200);
    const names = (await list.json()).result.tools.map((t: { name: string }) => t.name).sort();
    expect(names).toEqual(["get_task", "list_projects", "list_recent_activity", "list_tasks", "list_workspaces"]);

    const callRes = await POST(
      rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_workspaces", arguments: {} } }, h, token)
    );
    expect(callRes.status).toBe(200);
    const result = (await callRes.json()).result;
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent.workspaces[0].id).toBe(w.workspace.id);
  });

  it("READ_WRITE token lists 9 tools; calls run as the token's user", async () => {
    const rw = await createApiToken(w.member.id, { name: "rw", access: "READ_WRITE", expiresInDays: 7 });
    const h = { "mcp-protocol-version": PROTOCOL };
    const list = await POST(rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }, h, rw.token));
    expect((await list.json()).result.tools).toHaveLength(9);
    const res = await POST(
      rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "create_task", arguments: { projectId: w.project.id, title: "from http" } } }, h, rw.token)
    );
    expect((await res.json()).result.structuredContent.task.creatorId).toBe(w.member.id);
    expect(await prisma.task.count({ where: { projectId: w.project.id, title: "from http" } })).toBe(1);
  });

  it("a non-auth failure while authenticating is not turned into a 401", async () => {
    const spy = vi
      .spyOn(apiTokenService, "authenticateApiToken")
      .mockRejectedValueOnce(new Error("database unavailable"));
    try {
      await expect(POST(rpc(initialize, {}, token))).rejects.toThrow("database unavailable");
    } finally {
      spy.mockRestore();
    }
  });

  it("GET and DELETE -> 405", async () => {
    const get = await GET();
    expect(get.status).toBe(405);
    expect(get.headers.get("allow")).toBe("POST");
    expect((await DELETE()).status).toBe(405);
  });
});

import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { authenticateApiToken } from "@/services/api-token.service";
import { createMcpServer } from "@/lib/mcp/server";
import { RateLimitError, UnauthorizedError } from "@/lib/errors";
import { RATE_LIMITS } from "@/lib/constants";
import { hitRateLimit } from "@/services/rate-limit.service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BODY_BYTES = 256 * 1024;

const json = (status: number, message: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });

/**
 * Remote MCP endpoint (Streamable HTTP, stateless, JSON responses).
 * Trust boundary: ONLY `Authorization: Bearer rtb_...` is honoured; session cookies play no role.
 */
export async function POST(request: Request) {
  // DNS-rebinding / cross-site guard: a browser-sent foreign Origin is never legitimate here.
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== new URL(request.url).origin) {
    return json(403, "Forbidden: invalid Origin.");
  }

  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) {
    return json(413, "Request body is too large.");
  }

  let auth;
  try {
    auth = await authenticateApiToken(request.headers.get("authorization"));
  } catch (error) {
    // Only auth failures are 401; anything else (e.g. DB down) must surface as a 500.
    if (!(error instanceof UnauthorizedError)) throw error;
    return json(401, "Unauthorized.", { "WWW-Authenticate": 'Bearer realm="remote-task-board"' });
  }

  try {
    await hitRateLimit(`mcp-token:${auth.tokenId}`, RATE_LIMITS.mcpToken.limit, RATE_LIMITS.mcpToken.windowMs);
  } catch (error) {
    if (!(error instanceof RateLimitError)) throw error;
    return json(429, error.message, { "Retry-After": String(error.retryAfterSeconds) });
  }

  const server = createMcpServer({ userId: auth.userId, access: auth.access });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    // Response is fully materialised in JSON mode; release the per-request server.
    void server.close();
  }
}

const methodNotAllowed = () => json(405, "Method not allowed.", { Allow: "POST" });
export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;

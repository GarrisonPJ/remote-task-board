import { AppError } from "./errors";

const MAX_BODY_BYTES = 64 * 1024;

/**
 * Parses a request JSON body. Throws a 413 AppError (PAYLOAD_TOO_LARGE) above 64 KB and a
 * 400 AppError (INVALID_JSON) when malformed.
 */
export async function readJson(req: Request): Promise<unknown> {
  const tooLarge = () => new AppError("PAYLOAD_TOO_LARGE", "Request body is too large.", 413);

  if (Number(req.headers.get("content-length")) > MAX_BODY_BYTES) throw tooLarge();
  // Chunked requests have no Content-Length, so the text is measured too.
  const text = await req.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) throw tooLarge();

  try {
    return JSON.parse(text);
  } catch {
    throw new AppError("INVALID_JSON", "Request body must be valid JSON.", 400);
  }
}

import { AppError } from "./errors";

/** Parses a request JSON body, throwing a 400 AppError (INVALID_JSON) when malformed. */
export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new AppError("INVALID_JSON", "Request body must be valid JSON.", 400);
  }
}

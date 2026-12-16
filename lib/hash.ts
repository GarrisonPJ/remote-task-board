import { createHash } from "node:crypto";

/** sha256 hex digest. Used for values that are stored only as hashes (session tokens, API tokens). */
export const sha256Hex = (value: string) => createHash("sha256").update(value).digest("hex");

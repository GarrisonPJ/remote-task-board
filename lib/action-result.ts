import { mapError } from "./error-mapping";

export type ActionError = {
  code: string;
  message: string;
  details?: unknown;
};

/** Serializable result returned by every Server Action. Never carries raw errors or stacks. */
export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: ActionError };

/**
 * Runs a Server Action body and converts anything it throws into an
 * `ActionResult` via the shared `mapError` contract (same codes/messages as the REST API).
 */
export async function runAction<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (error) {
    const { status, code, message, details } = mapError(error);
    if (status === 500) {
      console.error("Unhandled action error:", error);
    }
    return { ok: false, error: { code, message, details } };
  }
}

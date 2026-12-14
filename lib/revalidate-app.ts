import { revalidatePath } from "next/cache";

/**
 * Invalidates the client router cache after a mutation so the current page re-renders
 * with fresh server data.
 *
 * All app pages are rendered per request (they read the session cookie) and there is no
 * server-side data cache, so only the client router cache can be stale. Invalidating the
 * root layout is therefore sufficient; finer-grained tags would add bookkeeping without
 * any caching benefit. Call from Server Actions only.
 */
export function revalidateApp(): void {
  revalidatePath("/", "layout");
}

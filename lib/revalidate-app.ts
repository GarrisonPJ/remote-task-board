import { revalidatePath } from "next/cache";

/**
 * Invalidates the client router cache after a mutation so the current page re-renders
 * with fresh server data.
 *
 * All app pages are rendered per request (they read the session cookie) and there is no
 * server-side data cache, so only the client router cache can be stale. Invalidating the
 * root layout is therefore sufficient; finer-grained tags would add bookkeeping without
 * any caching benefit. Call from Server Actions only.
 *
 * Next < 16.5 had a client-router bug that skipped committing revalidated trees under a
 * route-level loading.tsx (vercel/next.js#96109); tests/task-ui.spec.ts guards against it.
 */
export function revalidateApp(): void {
  revalidatePath("/", "layout");
}

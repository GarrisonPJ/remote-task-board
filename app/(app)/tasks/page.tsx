/**
 * Tasks page — Server Component.
 *
 * Filters live in the URL (see TaskFilters). The page parses the search params with the
 * same schema as GET /api/tasks and calls the service directly; changing a filter is a
 * navigation, so results stream in behind a Suspense boundary keyed by the query string.
 */

import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getUserFromSession } from "@/lib/auth";
import { listTasksQuerySchema } from "@/schemas/task.schema";
import { listTasks } from "@/services/task.service";
import { PaginationNav } from "@/components/common/PaginationNav";
import { TaskFilters } from "@/components/task/TaskFilters";
import { TaskList } from "@/components/task/TaskList";
import { TaskTable } from "@/components/task/TaskTable";
import { TaskTableSkeleton } from "@/components/task/TaskTableSkeleton";
import type { ListTasksQuery } from "@/schemas/task.schema";

type SearchParams = Record<string, string | string[] | undefined>;

/** Mirrors Object.fromEntries(URLSearchParams): the last value wins for repeated keys. */
function flattenSearchParams(params: SearchParams): Record<string, string> {
  const flat: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) {
    const last = Array.isArray(value) ? value[value.length - 1] : value;
    if (last !== undefined) flat[key] = last;
  }
  return flat;
}

function buildPageHref(params: Record<string, string>, page: number): string {
  const next = new URLSearchParams(params);
  if (page > 1) next.set("page", String(page));
  else next.delete("page");
  const qs = next.toString();
  return qs ? `/tasks?${qs}` : "/tasks";
}

/** "Clear all filters" target: everything reset except the selected workspace. */
function clearFiltersHref(params: Record<string, string>): string {
  return params.workspaceId
    ? `/tasks?${new URLSearchParams({ workspaceId: params.workspaceId })}`
    : "/tasks";
}

async function TaskResults({
  query,
  params,
  userId,
}: {
  query: ListTasksQuery;
  params: Record<string, string>;
  userId: string;
}) {
  const data = await listTasks(query, userId);

  // A stale or hand-edited page number past the end: go to the last page instead.
  if (data.items.length === 0 && data.meta.total > 0 && query.page > data.meta.totalPages) {
    redirect(buildPageHref(params, data.meta.totalPages));
  }

  if (data.items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <svg className="h-16 w-16 text-muted-foreground/30 mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
        </svg>
        <p className="text-lg font-medium">No tasks found</p>
        <p className="text-muted-foreground mt-1">
          Try adjusting your filters or{" "}
          <Link href={clearFiltersHref(params)} className="text-primary hover:underline">
            clear all filters
          </Link>
          .
        </p>
      </div>
    );
  }

  return (
    <>
      {/* Mobile: card layout */}
      <div className="md:hidden">
        <TaskList tasks={data.items} />
      </div>
      {/* Desktop: table layout */}
      <div className="hidden md:block">
        <TaskTable tasks={data.items} />
      </div>

      <PaginationNav
        currentPage={query.page}
        totalPages={data.meta.totalPages}
        buildHref={(page) => buildPageHref(params, page)}
      />

      <p className="text-sm text-muted-foreground text-center">
        {data.meta.total} task{data.meta.total !== 1 ? "s" : ""} found
      </p>
    </>
  );
}

function InvalidFilters({ params }: { params: Record<string, string> }) {
  return (
    <div className="flex flex-col items-center justify-center py-12 text-center">
      <svg className="h-12 w-12 text-destructive/60 mb-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
      </svg>
      <p className="text-destructive font-medium">Failed to load tasks</p>
      <p className="text-sm text-muted-foreground mt-1 mb-4">
        Some filters in the URL are invalid.
      </p>
      <Link href={clearFiltersHref(params)} className="text-sm text-primary hover:underline">
        Clear all filters
      </Link>
    </div>
  );
}

export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const user = await getUserFromSession();
  if (!user) redirect("/login");

  const params = flattenSearchParams(await searchParams);
  const parsed = listTasksQuerySchema.safeParse(params);

  return (
    <div className="space-y-8">
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href="/dashboard" className="hover:underline">Dashboard</Link>
          {" / "}
          <span>Tasks</span>
        </p>
        <h1 className="text-2xl font-bold mt-1">Tasks</h1>
      </div>

      <TaskFilters />

      {parsed.success ? (
        <Suspense
          key={JSON.stringify(params)}
          fallback={<TaskTableSkeleton />}
        >
          <TaskResults query={parsed.data} params={params} userId={user.id} />
        </Suspense>
      ) : (
        <InvalidFilters params={params} />
      )}
    </div>
  );
}

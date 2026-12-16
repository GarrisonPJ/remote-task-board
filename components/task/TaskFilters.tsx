"use client";

import { useSearchParams, useRouter, usePathname } from "next/navigation";
import { useCallback, useState, useEffect, useRef } from "react";
import { Input } from "@/components/ui/input";
import {
  buildFilterHref,
  syncSearchInput,
  type SearchSyncState,
} from "@/lib/task-filters";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { STATUS_LABELS, PRIORITY_LABELS } from "@/lib/constants";

export function TaskFilters() {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();

  const currentStatus = searchParams.get("status") ?? "ALL";
  const currentPriority = searchParams.get("priority") ?? "ALL";
  const currentQuery = searchParams.get("q") ?? "";
  const searchString = searchParams.toString();

  const [query, setQuery] = useState(currentQuery);
  const [syncState, setSyncState] = useState<SearchSyncState>({
    syncedUrlQuery: currentQuery,
    pushedQuery: currentQuery,
  });
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Re-sync the input when the URL changes from outside (back/forward, "clear filters").
  // Adjusting state during render avoids an extra effect-driven render pass.
  const sync = syncSearchInput(syncState, currentQuery);
  if (sync.state !== syncState) {
    setSyncState(sync.state);
    if (sync.nextInput !== null) setQuery(sync.nextInput);
  }

  const updateFilter = useCallback(
    (key: string, value: string) => {
      router.push(buildFilterHref(pathname, searchString, key, value));
    },
    [searchString, pathname, router]
  );

  useEffect(() => {
    if (query === currentQuery) return;
    debounceRef.current = setTimeout(() => {
      setSyncState((prev) => ({ ...prev, pushedQuery: query }));
      updateFilter("q", query);
    }, 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query, currentQuery, updateFilter]);

  return (
    <div className="flex flex-col sm:flex-row flex-wrap gap-3">
      <Input
        aria-label="Search tasks"
        placeholder="Search tasks..."
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="w-full md:max-w-xs"
      />

      <Select items={{ ALL: "All Statuses", ...STATUS_LABELS }} value={currentStatus} onValueChange={(v) => updateFilter("status", v ?? "")}>
        <SelectTrigger className="w-full sm:w-[150px] min-h-[44px] sm:min-h-0" aria-label="Filter by status">
          <SelectValue placeholder="All Statuses" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="ALL">All Statuses</SelectItem>
          <SelectItem value="TODO">To Do</SelectItem>
          <SelectItem value="IN_PROGRESS">In Progress</SelectItem>
          <SelectItem value="IN_REVIEW">In Review</SelectItem>
          <SelectItem value="DONE">Done</SelectItem>
          <SelectItem value="CANCELED">Canceled</SelectItem>
        </SelectContent>
      </Select>

      <Select items={{ ALL: "All Priorities", ...PRIORITY_LABELS }} value={currentPriority} onValueChange={(v) => v && updateFilter("priority", v)}>
        <SelectTrigger className="w-full sm:w-[150px] min-h-[44px] sm:min-h-0" aria-label="Filter by priority">
          <SelectValue placeholder="All Priorities" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="ALL">All Priorities</SelectItem>
          <SelectItem value="LOW">Low</SelectItem>
          <SelectItem value="MEDIUM">Medium</SelectItem>
          <SelectItem value="HIGH">High</SelectItem>
          <SelectItem value="URGENT">Urgent</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}

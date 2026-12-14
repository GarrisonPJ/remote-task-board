import { describe, it, expect } from "vitest";
import { TaskFilters } from "@/components/task/TaskFilters";
import {
  buildFilterHref,
  syncSearchInput,
  type SearchSyncState,
} from "@/lib/task-filters";

describe("TaskFilters", () => {
  it("exports a valid React component", () => {
    expect(TaskFilters).toBeDefined();
    expect(typeof TaskFilters).toBe("function");
  });
});

describe("buildFilterHref", () => {
  it("sets a filter and resets pagination", () => {
    expect(buildFilterHref("/tasks", "page=3&q=bug", "status", "DONE")).toBe(
      "/tasks?q=bug&status=DONE"
    );
  });

  it("removes a filter when set to ALL or empty", () => {
    expect(buildFilterHref("/tasks", "status=DONE&q=a", "status", "ALL")).toBe("/tasks?q=a");
    expect(buildFilterHref("/tasks", "q=a", "q", "")).toBe("/tasks?");
  });

  it("keeps the page when the page itself changes", () => {
    expect(buildFilterHref("/tasks", "q=a", "page", "2")).toBe("/tasks?q=a&page=2");
  });
});

describe("syncSearchInput (stale search state fix)", () => {
  const idle: SearchSyncState = { syncedUrlQuery: "", pushedQuery: "" };

  it("does nothing while the URL query is unchanged", () => {
    expect(syncSearchInput(idle, "")).toEqual({ state: idle, nextInput: null });
  });

  it("does not clobber typing when the URL merely echoes our own push", () => {
    const afterPush: SearchSyncState = { syncedUrlQuery: "", pushedQuery: "a" };
    const result = syncSearchInput(afterPush, "a");
    expect(result.nextInput).toBeNull();
    expect(result.state).toEqual({ syncedUrlQuery: "a", pushedQuery: "a" });
  });

  it("re-syncs the input on external changes such as back/forward", () => {
    const state: SearchSyncState = { syncedUrlQuery: "ab", pushedQuery: "ab" };
    const result = syncSearchInput(state, "a");
    expect(result.nextInput).toBe("a");
    expect(result.state).toEqual({ syncedUrlQuery: "a", pushedQuery: "a" });
  });

  it("re-syncs when 'clear filters' empties the URL query", () => {
    const state: SearchSyncState = { syncedUrlQuery: "bug", pushedQuery: "bug" };
    expect(syncSearchInput(state, "").nextInput).toBe("");
  });

  it("re-syncs on forward navigation to a query we had pushed earlier", () => {
    // push "a", push "ab", back to "a" (re-sync resets pushedQuery), forward to "ab".
    let state: SearchSyncState = { syncedUrlQuery: "ab", pushedQuery: "ab" };
    state = syncSearchInput(state, "a").state;
    expect(syncSearchInput(state, "ab").nextInput).toBe("ab");
  });
});

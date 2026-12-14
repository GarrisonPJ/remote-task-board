/** Pure helpers behind the URL-driven task filters (kept free of React for unit testing). */

/**
 * Returns the next URL for changing one filter. "ALL" / "" clear the filter;
 * any filter change resets pagination.
 */
export function buildFilterHref(
  pathname: string,
  currentSearch: string,
  key: string,
  value: string
): string {
  const params = new URLSearchParams(currentSearch);
  if (value === "ALL" || value === "") {
    params.delete(key);
  } else {
    params.set(key, value);
  }
  if (key !== "page") {
    params.delete("page");
  }
  return `${pathname}?${params.toString()}`;
}

export type SearchSyncState = {
  /** Last `?q=` value from the URL that has already been reflected in the input. */
  syncedUrlQuery: string;
  /** Last value this component itself pushed to the URL. */
  pushedQuery: string;
};

/**
 * Decides whether the search input must be overwritten after the URL's `q` changed.
 *
 * The input is the source of truth while the user types: a URL update that merely
 * echoes what we pushed ourselves must not clobber keystrokes typed since.
 * Any other change (back/forward, "clear filters" link) re-syncs the input.
 */
export function syncSearchInput(
  state: SearchSyncState,
  urlQuery: string
): { state: SearchSyncState; nextInput: string | null } {
  if (urlQuery === state.syncedUrlQuery) {
    return { state, nextInput: null };
  }
  if (urlQuery === state.pushedQuery) {
    return { state: { ...state, syncedUrlQuery: urlQuery }, nextInput: null };
  }
  return {
    state: { syncedUrlQuery: urlQuery, pushedQuery: urlQuery },
    nextInput: urlQuery,
  };
}

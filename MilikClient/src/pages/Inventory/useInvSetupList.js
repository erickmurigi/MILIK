import { useCallback, useMemo } from "react";
import { useSelector } from "react-redux";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "react-toastify";
import { selectCurrentCompany } from "../../redux/selectors";
import { useTabState } from "../../hooks/useTabState";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import { normalizeList } from "../../services/inventoryApi";
import { NS_PAGE_SIZE } from "./invUi";
import { activeBusinessId, pageSlice } from "./invHelpers";

const EMPTY = [];
const NO_KEYS = [];
function DEFAULT_ACTIVE(r) { return r.active !== false; }

/**
 * Shared loader for the small Inventory setup lists (categories, locations, units, tax groups,
 * payment methods, tills): the whole list is fetched once (React Query, per company), then
 * searched / filtered / paged on the client. Filters, page and page size live in tab state.
 *
 *   ns        route, used for tab-state keys
 *   queryKey  base React Query key (the company is appended); also invalidated by refresh()
 *   fetchList () => Promise<array | { data }>
 *   matches   (row, lowerCaseTerm) => boolean
 *   isActive  (row) => boolean   (defaults to row.active !== false)
 *   alsoInvalidate  extra query keys other pages read (e.g. "inv-categories-ref")
 *   where     optional extra filter (row) => boolean, e.g. a location picker (memoize it)
 */
export function useInvSetupList({ ns, queryKey, fetchList, matches, isActive = DEFAULT_ACTIVE, alsoInvalidate = NO_KEYS, where }) {
  const currentCompany = useSelector(selectCurrentCompany);
  const queryClient = useQueryClient();
  const business = activeBusinessId(currentCompany);
  const key = useMemo(() => [queryKey, business], [queryKey, business]);

  const { data, isFetching, refetch } = useQuery({
    queryKey: key,
    queryFn: async () => normalizeList(await fetchList(), "data"),
    enabled: !!business,
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  });
  const all = data || EMPTY;

  const [search, setSearch] = useTabState(`${ns}:search`, "");
  const [status, setStatus] = useTabState(`${ns}:status`, "");
  const [page, setPage] = useTabState(`${ns}:page`, 1);
  const [pageSize, setPageSize] = useTabState(`${ns}:pageSize`, NS_PAGE_SIZE);
  useChangeEffect(() => setPage(1), [search, status, pageSize]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all.filter((r) => {
      if (where && !where(r)) return false;
      if (status === "active" && !isActive(r)) return false;
      if (status === "inactive" && isActive(r)) return false;
      return !q || matches(r, q);
    });
  }, [all, search, status, matches, isActive, where]);
  const { pageRows, pages, page: safePage } = pageSlice(filtered, page, pageSize);
  const activeCount = useMemo(() => all.filter(isActive).length, [all, isActive]);

  const refresh = useCallback(() => {
    for (const k of alsoInvalidate) queryClient.invalidateQueries({ queryKey: [k] });
    return queryClient.invalidateQueries({ queryKey: [queryKey] });
  }, [queryClient, queryKey, alsoInvalidate]);

  // Run a write, toast, and refresh the list (and the lists other pages read).
  const write = useCallback(async (fn, okMessage, failMessage = "Could not save") => {
    try {
      await fn();
      if (okMessage) toast.success(okMessage);
      await refresh();
      return true;
    } catch (err) {
      toast.error(err?.response?.data?.message || failMessage);
      return false;
    }
  }, [refresh]);

  return {
    all, rows: pageRows, filteredCount: filtered.length, activeCount,
    loading: isFetching, blank: isFetching && !data, refetch, refresh, write,
    search, setSearch, status, setStatus,
    page: safePage, setPage, pages, pageSize, setPageSize,
  };
}

export const STATUS_FILTER_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
];

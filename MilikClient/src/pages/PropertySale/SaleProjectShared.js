import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";

// Small helpers shared by the project list, the project page and its modals. Kept free of JSX so it can export hooks
// and constants. Listing/unit constants live in utils/saleListingConstants.js and the form options in
// hooks/useSaleFormOptions.js because the Listings and Units pages use them too.

export const PROJECT_STATUS_MAP = {
  active:   "border-emerald-200 bg-emerald-50 text-emerald-700",
  archived: "border-slate-200 bg-slate-50 text-slate-500",
};

// Solid swatches for legends and progress segments (same hue family as the status badge classes)
export const STATUS_SWATCH = {
  available:      "bg-emerald-400",
  reserved:       "bg-amber-400",
  under_contract: "bg-[#0B3B2E]",
  sold:           "bg-slate-700",
  withdrawn:      "bg-rose-300",
};

export const errorMessage = (err, fallback) => err?.response?.data?.message || fallback;

// Small neutral marker for deposit-only projects/deals (buyer pays a deposit to a programme, not the company)
export const DEPOSIT_ONLY_BADGE_CLASS = "inline-flex shrink-0 items-center border border-[#0B3B2E]/30 bg-[#0B3B2E]/5 px-1 py-px text-[9px] font-black uppercase tracking-wide text-[#0B3B2E]";

// Agency commission collection on deposit-only deals (owed by the programme)
export const COLLECTION_STATUS_LABEL = {
  not_earned:  "Not earned",
  earned:      "Earned",
  partly_paid: "Partly paid",
  paid:        "Paid",
  written_off: "Written off",
};
export const COLLECTION_STATUS_BADGE = {
  not_earned:  "border-slate-200 bg-slate-50 text-slate-500",
  earned:      "border-amber-200 bg-amber-50 text-amber-700",
  partly_paid: "border-blue-200 bg-blue-50 text-blue-700",
  paid:        "border-emerald-200 bg-emerald-50 text-emerald-700",
  written_off: "border-rose-200 bg-rose-50 text-rose-600",
};

export const isDepositOnlyCommission = (c) => c?.collectionMode === "deposit_only" && c?.collectionStatus && c.collectionStatus !== "none";

// What the programme still owes on an agency commission: receivable − received − written off
export const commissionOutstanding = (c) =>
  Math.max(0, Math.round((Number(c?.receivableAmount || 0) - Number(c?.receivedAmount || 0) - Number(c?.writtenOffAmount || 0)) * 100) / 100);

export const fmtPct = (n) => (n == null || !Number.isFinite(Number(n)) ? "—" : `${Number(n).toFixed(1).replace(/\.0$/, "")}%`);

// Refreshes everything a project change can touch. Without an id (the Projects list) every project's
// detail/units are refreshed. Includes the project pickers on other pages (Leads, Units, Owner
// Statements, Availability, report filters) so a new or renamed project shows there at once.
export const useProjectInvalidate = (biz, id) => {
  const queryClient = useQueryClient();
  return useCallback(() => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["sale-projects", biz] }),
    queryClient.invalidateQueries({ queryKey: id ? ["sale-project", biz, id] : ["sale-project", biz] }),
    queryClient.invalidateQueries({ queryKey: id ? ["sale-project-units", biz, id] : ["sale-project-units", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-listings", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-listings-ref", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-projects-ref", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-report-projects", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-rep-projects", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-dashboard"] }),
  ]), [queryClient, biz, id]);
};

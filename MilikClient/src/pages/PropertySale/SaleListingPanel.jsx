import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FaEdit, FaPrint } from "react-icons/fa";
import { toast } from "react-toastify";
import StatusBadge from "../../components/common/StatusBadge";
import { saleApi, fmtKES } from "../../services/propertySaleApi";
import { fmtDate } from "../../utils/dates";
import { LISTING_STATUS_MAP } from "../../utils/saleListingConstants";
import SalePhotoGallery from "./SalePhotoGallery";
import { PanelButton, PanelEmpty, PanelFacts, PanelFooter, PanelStats, SalePanel } from "./SaleDealPanelShared";
import { pickPanelTab } from "./salePanelTabs";

const errorMessage = (err, fallback) => err?.response?.data?.message || fallback;

// Deal-status colors mirrored from SaleDeals.jsx's own DEAL_STATUS_MAP (kept local here rather than
// shared/exported — this is the only other place a deal status badge is rendered).
const DEAL_STATUS_MAP = {
  active:    "border-[#B7C9C0] bg-[#F1F6F3] text-[#0B3B2E]",
  closed:    "border-emerald-200 bg-emerald-50 text-emerald-700",
  cancelled: "border-slate-200 bg-slate-50 text-slate-500",
};

// Every deal this unit has ever been part of — active, closed AND cancelled (listDeals hides
// cancelled ones by default everywhere else; includeCancelled:true is what makes this the unit's
// FULL history, not just its current state). Phileo acceptance test 2.9.
function ListingDealHistory({ deals }) {
  if (!deals.length) return <PanelEmpty>No deals on this property yet.</PanelEmpty>;
  return (
    <div className="divide-y divide-slate-100">
      {deals.map((d) => (
        <div key={d._id} className="flex items-center justify-between gap-2 px-4 py-2">
          <div className="min-w-0">
            <div className="font-mono text-[11px] font-black text-slate-800">{d.dealNumber}</div>
            <div className="truncate text-[10px] text-slate-500">{d.buyer?.fullName || "—"} · {fmtDate(d.dealDate)}</div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-0.5">
            <StatusBadge status={d.status} map={DEAL_STATUS_MAP} />
            <span className="text-[10px] font-bold tabular-nums text-slate-500">{fmtKES(d.agreedPrice)}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

// Every change to the unit's standard or approved price, one line each, newest first (from the audit trail,
// so changes made before this panel existed show too; a bulk reprice of the project is marked).
function ListingPriceHistory({ rows }) {
  if (!rows.length) return <PanelEmpty>No price changes recorded.</PanelEmpty>;
  return (
    <div className="divide-y divide-slate-100">
      {rows.map((h, i) => (
        <div key={i} className="px-4 py-1.5 text-[10px] text-slate-600" title={[h.reason, h.by && `by ${h.by}`].filter(Boolean).join(" · ")}>
          <span className="text-slate-400">{fmtDate(h.at)}</span>
          {" · "}<span className="font-semibold text-slate-700">{h.what}</span>
          {" "}<span className="tabular-nums">{h.from != null ? fmtKES(h.from) : "—"}</span>
          {" → "}<span className="font-bold tabular-nums text-slate-900">{h.to != null ? fmtKES(h.to) : "—"}</span>
          {h.bulk && <span className="text-slate-400"> · bulk</span>}
          {h.by && <span className="text-slate-400"> · {h.by}</span>}
          {h.reason && <div className="truncate text-slate-400">{h.reason}</div>}
        </div>
      ))}
    </div>
  );
}

/**
 * Right-hand detail panel for a listing or a unit (same panel on the Listings and Units pages), on the shared
 * SalePanel layout: price pinned, then Details / Deals / Price history / Photos tabs. `detailRows` is a list of
 * [label, value] pairs built by the page (blank values are skipped). Reserve / Release show only when the page
 * passes onStatusChange.
 */
export default function SaleListingPanel({
  row, detailRows, editLabel, emptyHint = "Upload photos to showcase this property to buyers",
  onClose, onEdit, onPrint, onChanged, statusBusy, onStatusChange,
}) {
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState("details");

  const { data: dealsData } = useQuery({
    queryKey: ["sale-listing-deal-history", row._id],
    queryFn: () => saleApi.listDeals({ listingId: row._id, includeCancelled: true, limit: 50 }),
    staleTime: 30_000,
  });
  const { data: priceData } = useQuery({
    queryKey: ["sale-listing-price-history", row._id],
    queryFn: () => saleApi.getListingPriceHistory(row._id),
    staleTime: 0, // re-read each time the panel opens: a price/agent change must show at once
  });
  const deals = dealsData?.data ?? [];
  const priceRows = priceData?.data ?? [];
  const images = row.images || [];

  const upload = async (files) => {
    setBusy(true);
    try {
      const fd = new FormData();
      files.forEach((f) => fd.append("images", f));
      await saleApi.uploadListingImages(row._id, fd);
      await onChanged?.();
      toast.success(`${files.length} photo${files.length > 1 ? "s" : ""} uploaded`);
    } catch (err) {
      toast.error(errorMessage(err, "Upload failed"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (url) => {
    if (busy) return;
    setBusy(true);
    try {
      await saleApi.deleteListingImage(row._id, url);
      await onChanged?.();
      toast.success("Photo removed");
    } catch (err) {
      toast.error(errorMessage(err, "Failed to remove photo"));
    } finally {
      setBusy(false);
    }
  };

  const statusBusyNow = Boolean(statusBusy?.[row._id]);
  const discounted = row.approvedPrice != null && row.approvedPrice < row.askingPrice;
  const tabs = [
    { key: "details", label: "Details" },
    { key: "deals", label: "Deals", count: deals.length },
    { key: "prices", label: "Price history", count: priceRows.length },
    { key: "photos", label: "Photos", count: images.length },
  ];
  const active = pickPanelTab(tabs, tab);

  return (
    <SalePanel
      code={row.listingNumber}
      badges={<StatusBadge status={row.status} map={LISTING_STATUS_MAP} />}
      title={row.title}
      onClose={onClose}
      summary={
        <PanelStats items={[
          { label: "Standard price", value: fmtKES(row.askingPrice) },
          ...(discounted ? [{ label: "Approved price", value: fmtKES(row.approvedPrice), cls: "text-emerald-700" }] : []),
        ]} />
      }
      tabs={tabs}
      activeTab={active}
      onTabChange={setTab}
      footer={
        <PanelFooter
          left={<>
            <PanelButton tone="brand" icon={FaEdit} label={editLabel} onClick={() => onEdit(row)} />
            {onStatusChange && row.status === "available" && (
              <PanelButton tone="warn" label="Reserve" disabled={statusBusyNow} onClick={() => onStatusChange(row, "reserved")} />
            )}
            {onStatusChange && row.status === "reserved" && (
              <PanelButton label="Release" disabled={statusBusyNow} onClick={() => onStatusChange(row, "available")} />
            )}
          </>}
          right={<PanelButton icon={FaPrint} label="Print" onClick={() => onPrint(row)} />}
        />
      }
    >
      {active === "details" && <PanelFacts rows={detailRows} capitalize />}
      {active === "deals" && <ListingDealHistory deals={deals} />}
      {active === "prices" && <ListingPriceHistory rows={priceRows} />}
      {active === "photos" && <SalePhotoGallery images={images} busy={busy} onUpload={upload} onDelete={remove} emptyHint={emptyHint} />}
    </SalePanel>
  );
}

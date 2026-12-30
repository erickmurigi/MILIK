// Expiring Stock: batches of batch-tracked products that are expired or expire within 30/60/90 days,
// earliest first, valued at average cost. A row's write-off takes exactly that batch out.
import React, { useCallback, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useSelector } from "react-redux";
import { toast } from "react-toastify";
import { FaPrint, FaRedoAlt, FaTrashAlt } from "react-icons/fa";
import { selectCurrentCompany } from "../../redux/selectors";
import InventoryShell from "./InventoryShell";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import PaginationBar from "../../components/PaginationBar";
import AppSelect from "../../components/common/AppSelect";
import { useTabState } from "../../hooks/useTabState";
import { usePagedList } from "../../hooks/usePagedList";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import useDebounce from "../../hooks/useDebounce";
import { inventoryPages, toPage } from "../../services/inventoryApi";
import { NS_PAGE_SIZE, Pill, cell, cellLast, actionBtnDanger } from "./invUi";
import { activeBusinessId, fmtAmt, fmtQty, fmtDateShort } from "./invHelpers";
import { printInvList, fetchAllForPrint } from "./invPrint";
import { useLocationOptions } from "./invStockPickers";

const NS = "/inventory/expiring";
const WINDOW_OPTIONS = [
  { value: "30", label: "Within 30 days" },
  { value: "60", label: "Within 60 days" },
  { value: "90", label: "Within 90 days" },
  { value: "expired", label: "Expired only" },
];
const COLUMNS = [
  { label: "Product" },
  { label: "Batch", width: "14%" },
  { label: "Location", width: "13%" },
  { label: "Expires", width: "10%" },
  { label: "On hand", align: "right", width: "10%" },
  { label: "Value (KES)", align: "right", width: "12%" },
  { label: "Status", width: "11%" },
];
const status = (b) => {
  if (b.daysLeft === null || b.daysLeft === undefined) return { tone: "slate", text: "-" };
  if (b.daysLeft < 0) return { tone: "red", text: "Expired" };
  if (b.daysLeft === 0) return { tone: "red", text: "Today" };
  return { tone: b.daysLeft <= 30 ? "amber" : "slate", text: `${b.daysLeft} day${b.daysLeft === 1 ? "" : "s"}` };
};

const InvExpiringStock = () => {
  const company = useSelector(selectCurrentCompany);
  const business = activeBusinessId(company);
  const { locationOptions } = useLocationOptions();
  const [days, setDays] = useTabState(`${NS}:days`, "30");
  const [location, setLocation] = useTabState(`${NS}:location`, "");
  const [searchText, setSearchText] = useTabState(`${NS}:search`, "");
  const [page, setPage] = useTabState(`${NS}:page`, 1);
  const [pageSize, setPageSize] = useTabState(`${NS}:pageSize`, NS_PAGE_SIZE);
  const navigate = useNavigate();
  const search = useDebounce(searchText, 350);
  useChangeEffect(() => { setPage(1); }, [days, location, search, pageSize]);

  const params = useMemo(() => (business ? {
    business, days, location: location || undefined, search: search || undefined, page, limit: pageSize,
  } : null), [business, days, location, search, page, pageSize]);
  const fetchPage = useCallback(({ business: _b, ...p }, opts) => inventoryPages.expiring(p, opts).then(toPage), []);
  const onError = useCallback(() => toast.error("Could not load expiring stock"), []);
  const { rows, total, pages, meta: summary, loading, reload, prefetchPage } = usePagedList(NS, params, fetchPage, { onError });

  const renderRow = useCallback((b) => {
    const st = status(b);
    return (
      <>
        <td className={`${cell} truncate normal-case`} title={[b.product?.name, b.product?.sku].filter(Boolean).join(" · ")}>
          <span className="font-semibold text-slate-900">{b.product?.name}</span>
          {b.product?.sku && <span className="ml-1.5 text-slate-500">· {b.product.sku}</span>}
        </td>
        <td className={`${cell} truncate normal-case font-semibold text-slate-800`}>{b.batchNumber || "Unbatched"}</td>
        <td className={`${cell} truncate normal-case text-slate-700`}>{b.location?.name || "-"}</td>
        <td className={`${cell} tabular-nums ${b.daysLeft < 0 ? "font-bold text-red-600" : "text-slate-800"}`}>{fmtDateShort(b.expiryDate)}</td>
        <td className={`${cell} text-right font-semibold tabular-nums text-slate-900`}>{fmtQty(b.qtyOnHand)}<span className="ml-1 font-normal normal-case text-slate-500">{b.product?.unitOfMeasure}</span></td>
        <td className={`${cell} text-right tabular-nums text-slate-900`}>{fmtAmt(b.value)}</td>
        <td className={cellLast}><Pill tone={st.tone}>{st.text}</Pill></td>
      </>
    );
  }, []);

  const renderActions = useCallback((b) => (
    <div className="flex justify-end">
      <button type="button" title="Write off this batch" onClick={() => navigate("/inventory/adjustments/new", { state: { initial: {
        type: "writeoff",
        location: String(b.location?._id || ""),
        product: String(b.product?._id || ""),
        qty: String(b.qtyOnHand),
        batch: b.batchNumber || "",
        notes: b.daysLeft < 0 ? `Expired ${fmtDateShort(b.expiryDate)}` : "",
      } } })} className={actionBtnDanger}><FaTrashAlt size={11} /></button>
    </div>
  ), [navigate]);

  const [printing, setPrinting] = useState(false);
  const print = async () => {
    setPrinting(true);
    const pg = await fetchAllForPrint(inventoryPages.expiring, params);
    setPrinting(false);
    if (!pg) return;
    const s = pg.meta || {};
    printInvList({
      title: "Expiring Stock",
      company,
      filters: [
        ["Window", WINDOW_OPTIONS.find((o) => o.value === days)?.label || days],
        ["Location", locationOptions.find((o) => o.value === location)?.label || "All locations"],
        ["Search", search],
      ],
      summaryItems: [["Batches", String(s.count || 0)], ["Expired", String(s.expiredCount || 0), s.expiredCount ? "neg" : ""], ["Value at cost", `KES ${fmtAmt(s.value)}`]],
      columns: [
        { label: "Product", value: (b) => [b.product?.name, b.product?.sku].filter(Boolean).join(" · ") },
        { label: "Batch", value: (b) => b.batchNumber || "Unbatched" },
        { label: "Location", value: (b) => b.location?.name || "" },
        { label: "Expires", value: (b) => fmtDateShort(b.expiryDate), tone: (b) => (b.daysLeft < 0 ? "neg" : "") },
        { label: "On hand", align: "right", value: (b) => `${fmtQty(b.qtyOnHand)} ${b.product?.unitOfMeasure || ""}`.trim() },
        { label: "Value (KES)", align: "right", value: (b) => fmtAmt(b.value), sum: (b) => Number(b.value || 0), format: fmtAmt },
        { label: "Status", value: (b) => status(b).text, tone: (b) => (b.daysLeft < 0 ? "neg" : "") },
      ],
      rows: pg.data,
      noun: ["batch", "batches"],
    });
  };

  const hasFilters = !!(location || searchText || days !== "30");
  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Stat label="Batches" value={summary?.count ?? total} />
        <ListToolbar.Stat label="Expired" value={summary?.expiredCount ?? 0} tone={summary?.expiredCount ? "warn" : "neutral"} title={`KES ${fmtAmt(summary?.expiredValue)} at cost`} />
        <ListToolbar.Stat label="Value at cost" value={`KES ${fmtAmt(summary?.value)}`} />
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-[180px]" placeholder="Product, SKU or batch…" value={searchText} onChange={(e) => setSearchText(e.target.value)} />
        <AppSelect value={days} onChange={(v) => setDays(v || "30")} options={WINDOW_OPTIONS} compact />
        <AppSelect value={location} onChange={(v) => setLocation(v ?? "")} options={locationOptions} placeholder="All locations" clearable compact />
        {hasFilters && <ListToolbar.Button onClick={() => { setSearchText(""); setLocation(""); setDays("30"); }} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={() => reload()} icon={FaRedoAlt} variant="outline" iconClassName={loading ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
        <ListToolbar.Button onClick={print} icon={FaPrint} variant="outline" disabled={!rows.length || printing}>{printing ? "Preparing…" : "Print"}</ListToolbar.Button>
      </ListToolbar>
      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={COLUMNS}
          rows={rows}
          loading={loading && rows.length === 0}
          refreshing={loading && rows.length > 0}
          tableFixed
          minWidth="900px"
          actionsWidth="64px"
          empty={hasFilters ? "Nothing expiring in this filter." : "Nothing expires in the next 30 days. Turn on Batches & expiry on a product to track expiry dates."}
          renderRow={renderRow}
          renderActions={renderActions}
        />
        <PaginationBar
          page={page}
          pages={pages}
          total={total}
          label="batches"
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          loading={loading}
          onPrefetch={prefetchPage}
        />
      </div>
    </InventoryShell>
  );
};

export default InvExpiringStock;

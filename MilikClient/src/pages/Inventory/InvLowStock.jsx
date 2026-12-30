import React, { useCallback, useDeferredValue, useMemo, useState } from "react";
import { useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { FaFileInvoice, FaPrint, FaRedoAlt } from "react-icons/fa";
import { selectCurrentCompany } from "../../redux/selectors";
import InventoryShell from "./InventoryShell";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import AppSelect from "../../components/common/AppSelect";
import { useTabState } from "../../hooks/useTabState";
import { inventoryApi, normalizeList } from "../../services/inventoryApi";
import { Pill, cell, cellLast, actionBtn } from "./invUi";
import { activeBusinessId, fmtAmt, fmtQty } from "./invHelpers";
import { printInvList } from "./invPrint";
import { suggestQty } from "./invStockPickers";

const NS = "/inventory/low-stock";
const COLUMNS = [
  { label: "Product" },
  { label: "Category", width: "13%" },
  { label: "On hand", align: "right", width: "11%" },
  { label: "Reorder at", align: "right", width: "10%" },
  { label: "Short by", align: "right", width: "9%" },
  { label: "Suggest order", align: "right", width: "11%" },
  { label: "Status", width: "8%" },
];


const InvLowStock = () => {
  const navigate = useNavigate();
  const company = useSelector(selectCurrentCompany);
  const business = activeBusinessId(company);
  const [category, setCategory] = useTabState(`${NS}:category`, "");
  const [search, setSearch] = useTabState(`${NS}:search`, "");
  const [selected, setSelected] = useState(() => new Set());

  const { data, isFetching, refetch } = useQuery({
    queryKey: ["inv-low-stock", business],
    queryFn: ({ signal }) => inventoryApi.getLowStock({}, { signal }),
    enabled: !!business,
    placeholderData: (prev) => prev,
  });
  const all = useMemo(() => normalizeList(data, "data").map((i) => ({ ...i, _id: String(i.product?._id) })), [data]);
  const categories = useMemo(() => [...new Set(all.map((i) => i.product?.category?.name).filter(Boolean))].sort().map((c) => ({ value: c, label: c })), [all]);
  // filtering waits for the typing, so keystrokes never lag behind the table
  const deferredSearch = useDeferredValue(search);
  const rows = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return all.filter((i) => (!category || i.product?.category?.name === category)
      && (!q || `${i.product?.name} ${i.product?.sku || ""}`.toLowerCase().includes(q)));
  }, [all, category, deferredSearch]);
  const outCount = useMemo(() => rows.filter((i) => i.balance <= 0).length, [rows]);
  const orderValue = useMemo(() => rows.reduce((s, i) => s + suggestQty(i) * Number(i.product?.costPrice || 0), 0), [rows]);

  const toggleRow = useCallback((r) => setSelected((p) => { const n = new Set(p); if (n.has(r._id)) n.delete(r._id); else n.add(r._id); return n; }), []);
  const allChecked = rows.length > 0 && rows.every((r) => selected.has(r._id));
  const toggleAll = () => setSelected(() => (allChecked ? new Set() : new Set(rows.map((r) => r._id))));

  const orderItems = useCallback((items) => {
    navigate("/inventory/purchase-orders/new", {
      state: {
        newPoLines: items.map((i) => ({ product: i.product._id, name: i.product.name, qty: suggestQty(i), unitCost: Number(i.product.costPrice || 0) })),
        // every item from the same preferred supplier: the order is already addressed to them
        newPoSupplier: (() => {
          const ids = [...new Set(items.map((i) => String(i.product?.preferredSupplier?._id || "")))];
          return ids.length === 1 && ids[0] ? ids[0] : "";
        })(),
      },
    });
  }, [navigate]);

  const renderRow = useCallback((i) => {
    const out = i.balance <= 0;
    return (
      <>
        <td className={`${cell} truncate normal-case`}>
          <span className="font-semibold text-slate-900">{i.product?.name}</span>
          {i.product?.sku && <span className="ml-1.5 text-slate-500">· {i.product.sku}</span>}
          {i.product?.preferredSupplier?.name && <span className="ml-1.5 text-slate-500">· from {i.product.preferredSupplier.name}</span>}
        </td>
        <td className={`${cell} truncate normal-case text-slate-700`}>{i.product?.category?.name || "-"}</td>
        <td className={`${cell} text-right font-semibold tabular-nums ${out ? "text-red-600" : "text-slate-900"}`}>{fmtQty(i.balance)}<span className="ml-1 font-normal normal-case text-slate-500">{i.product?.unitOfMeasure}</span></td>
        <td className={`${cell} text-right tabular-nums text-slate-700`}>{fmtQty(i.reorderLevel)}</td>
        <td className={`${cell} text-right tabular-nums text-slate-900`}>{i.deficit > 0 ? fmtQty(i.deficit) : "-"}</td>
        <td className={`${cell} text-right font-bold tabular-nums text-slate-900`} title={`Cost about KES ${fmtAmt(suggestQty(i) * Number(i.product?.costPrice || 0))}`}>{fmtQty(suggestQty(i))}</td>
        <td className={cellLast}><Pill tone={out ? "red" : "amber"}>{out ? "Out" : "Low"}</Pill></td>
      </>
    );
  }, []);

  const renderActions = useCallback((i) => (
    <div className="flex justify-end">
      <button type="button" title="Order this item" onClick={() => orderItems([i])} className={actionBtn}><FaFileInvoice size={11} /></button>
    </div>
  ), [orderItems]);

  const selectedRows = rows.filter((r) => selected.has(r._id));
  const print = () => printInvList({
    title: "Low Stock & Reorder List",
    company,
    filters: [["Category", category || "All categories"], ["Search", search]],
    summaryItems: [["Low", String(rows.length - outCount)], ["Out of stock", String(outCount), outCount ? "neg" : ""], ["Suggested order", `KES ${fmtAmt(orderValue)}`]],
    columns: [
      { label: "Product", value: (i) => [i.product?.name, i.product?.sku].filter(Boolean).join(" · ") },
      { label: "Category", value: (i) => i.product?.category?.name || "" },
      { label: "On hand", align: "right", value: (i) => fmtQty(i.balance) },
      { label: "Reorder at", align: "right", value: (i) => fmtQty(i.reorderLevel) },
      { label: "Suggest order", align: "right", bold: true, value: (i) => fmtQty(suggestQty(i)) },
      { label: "Est. cost (KES)", align: "right", value: (i) => fmtAmt(suggestQty(i) * Number(i.product?.costPrice || 0)), sum: (i) => suggestQty(i) * Number(i.product?.costPrice || 0), format: fmtAmt },
      { label: "Status", value: (i) => (i.balance <= 0 ? "Out" : "Low"), tone: (i) => (i.balance <= 0 ? "neg" : "") },
    ],
    rows: selectedRows.length ? selectedRows : rows,
    noun: ["product", "products"],
  });

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Stat label="Low" value={rows.length - outCount} />
        <ListToolbar.Stat label="Out of stock" value={outCount} tone={outCount ? "warn" : "neutral"} />
        <ListToolbar.Stat label="Suggested order" value={`KES ${fmtAmt(orderValue)}`} title="Suggested quantities × average cost" />
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-[180px]" placeholder="Product or SKU…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <AppSelect value={category} onChange={(v) => setCategory(v ?? "")} options={categories} placeholder="All categories" clearable compact />
        {(search || category) && <ListToolbar.Button onClick={() => { setSearch(""); setCategory(""); }} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={() => refetch()} icon={FaRedoAlt} variant="outline" iconClassName={isFetching ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
        <ListToolbar.Button onClick={print} icon={FaPrint} variant="outline" disabled={!rows.length}>Print</ListToolbar.Button>
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={() => orderItems(selectedRows.length ? selectedRows : rows)} icon={FaFileInvoice} disabled={!rows.length}>
          {selectedRows.length ? `Order ${selectedRows.length} selected` : "Order all"}
        </ListToolbar.Button>
      </ListToolbar>
      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={COLUMNS}
          rows={rows}
          loading={isFetching && !data}
          refreshing={isFetching && !!data}
          tableFixed
          minWidth="860px"
          actionsWidth="84px"
          empty={search || category ? "Nothing low in this filter." : "Everything is above its reorder level. Set reorder levels on products to get alerts here."}
          renderRow={renderRow}
          renderActions={renderActions}
          checkboxes
          allChecked={allChecked}
          someChecked={selectedRows.length > 0 && !allChecked}
          onCheckAll={toggleAll}
          isChecked={(r) => selected.has(r._id)}
          onCheckRow={toggleRow}
          onRowClick={toggleRow}
        />
      </div>
    </InventoryShell>
  );
};

export default InvLowStock;

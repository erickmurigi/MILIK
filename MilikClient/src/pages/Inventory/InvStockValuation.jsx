import React, { useCallback, useDeferredValue, useMemo } from "react";
import { useSelector } from "react-redux";
import { useQuery } from "@tanstack/react-query";
import { FaPrint, FaRedoAlt } from "react-icons/fa";
import { selectCurrentCompany } from "../../redux/selectors";
import InventoryShell from "./InventoryShell";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import AppSelect from "../../components/common/AppSelect";
import { useTabState } from "../../hooks/useTabState";
import { inventoryApi, normalizeList } from "../../services/inventoryApi";
import { cell, cellLast } from "./invUi";
import { activeBusinessId, fmtAmt, fmtQty } from "./invHelpers";
import { useInvLocations } from "./invStockPickers";
import { printInvList } from "./invPrint";

const NS = "/inventory/valuation";
const COLUMNS = [
  { label: "Product" },
  { label: "SKU", width: "14%" },
  { label: "On hand", align: "right", width: "14%" },
  { label: "Avg cost", align: "right", width: "14%" },
  { label: "Value", align: "right", width: "16%" },
];

// Stock on hand × weighted average cost, per location — the figure the Inventory (1300) account carries.
const InvStockValuation = () => {
  const company = useSelector(selectCurrentCompany);
  const business = activeBusinessId(company);
  const [location, setLocation] = useTabState(`${NS}:location`, "");
  const [search, setSearch] = useTabState(`${NS}:search`, "");

  const locations = useInvLocations();
  const { data, isFetching, refetch } = useQuery({
    queryKey: ["inv-stock-valuation", business, location],
    queryFn: ({ signal }) => inventoryApi.getValuation({ location: location || undefined }, { signal }),
    enabled: !!business,
    placeholderData: (prev) => prev,
  });
  // the helper unwraps to the rows; grandTotal is recomputed from them
  const allRows = useMemo(() => normalizeList(data, "data"), [data]);
  // filtering a long report waits for the typing, so keystrokes never lag behind the table
  const deferredSearch = useDeferredValue(search);
  const rows = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return q ? allRows.filter((r) => `${r.product?.name} ${r.product?.sku || ""}`.toLowerCase().includes(q)) : allRows;
  }, [allRows, deferredSearch]);
  const totalValue = useMemo(() => rows.reduce((s, r) => s + Number(r.totalValue || 0), 0), [rows]);
  const transitValue = useMemo(() => rows.reduce((s, r) => s + (r.inTransit ? Number(r.totalValue || 0) : 0), 0), [rows]);
  const productCount = useMemo(() => new Set(rows.map((r) => String(r.product?._id))).size, [rows]);
  // Stock vs books — sent only for the whole company: the stock must equal the Inventory account (1300)
  const booksValue = data?.booksValue;
  const booksDiff = Number(data?.booksDifference || 0);
  const booksOff = booksValue !== undefined && Math.abs(booksDiff) >= 1;
  const locationOptions = useMemo(() => locations.map((l) => ({ value: l._id, label: l.name })), [locations]);

  const renderRow = useCallback((r) => (
    <>
      <td className={`${cell} truncate normal-case font-semibold text-slate-900`} title={r.inTransit ? `On the way: ${(r.transfers || []).join(", ")}` : undefined}>
        {r.product?.name || "-"}
        {r.inTransit && r.transfers?.length > 0 && <span className="ml-1.5 font-normal text-slate-500">· {r.transfers.join(", ")}</span>}
      </td>
      <td className={`${cell} truncate normal-case text-slate-600`}>{r.product?.sku || "-"}</td>
      <td className={`${cell} text-right tabular-nums text-slate-900`}>{fmtQty(r.balance)}<span className="ml-1 normal-case text-slate-500">{r.product?.unitOfMeasure}</span></td>
      <td className={`${cell} text-right tabular-nums text-slate-700`}>{fmtAmt(r.unitCost)}</td>
      <td className={`${cellLast} text-right font-bold tabular-nums text-slate-900`}>{fmtAmt(r.totalValue)}</td>
    </>
  ), []);
  const renderGroup = useCallback((items, key) => (
    <div className="flex w-full items-center gap-4 normal-case">
      <span className="font-black text-slate-800">{key}<span className="ml-1.5 font-normal text-slate-500">· {items.length} product{items.length === 1 ? "" : "s"}</span></span>
      <span className="ml-auto font-black tabular-nums text-slate-900">KES {fmtAmt(items.reduce((s, r) => s + Number(r.totalValue || 0), 0))}</span>
    </div>
  ), []);
  const renderFooter = useCallback(() => (
    <>
      <td className={`${cell} font-black uppercase text-slate-900`} colSpan={4}>Total stock value</td>
      <td className={`${cellLast} text-right font-black tabular-nums text-slate-900`}>{fmtAmt(totalValue)}</td>
    </>
  ), [totalValue]);

  const print = () => printInvList({
    title: "Stock Valuation",
    subtitle: "Stock on hand × average cost",
    company,
    filters: [["Location", locationOptions.find((o) => o.value === location)?.label || "All locations"], ["Search", search]],
    summaryItems: [
      ["Stock value", `KES ${fmtAmt(totalValue)}`], ...(transitValue ? [["Of which in transit", `KES ${fmtAmt(transitValue)}`]] : []), ["Products", String(productCount)],
      ...(booksValue !== undefined && !search ? [["Inventory account (1300)", `KES ${fmtAmt(booksValue)}`]] : []),
    ],
    columns: [
      { label: "Product", value: (r) => (r.inTransit && r.transfers?.length ? `${r.product?.name || "-"} · ${r.transfers.join(", ")}` : r.product?.name || "-") },
      { label: "SKU", value: (r) => r.product?.sku || "" },
      { label: "On hand", align: "right", value: (r) => `${fmtQty(r.balance)} ${r.product?.unitOfMeasure || ""}`.trim() },
      { label: "Avg cost", align: "right", value: (r) => fmtAmt(r.unitCost) },
      { label: "Value (KES)", align: "right", bold: true, value: (r) => fmtAmt(r.totalValue), sum: (r) => Number(r.totalValue || 0), format: fmtAmt },
    ],
    rows,
    groupBy: (r) => r.location?.name || "Unknown location",
    noun: ["product", "products"],
    groupNoun: ["location", "locations"],
  });

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Stat label="Stock value" value={`KES ${fmtAmt(totalValue)}`} />
        {transitValue > 0 && <ListToolbar.Stat label="In transit" value={`KES ${fmtAmt(transitValue)}`} title="Sent between locations but not yet received — still part of stock value" />}
        <ListToolbar.Stat label="Products" value={productCount} />
        {booksValue !== undefined && !search && (
          <ListToolbar.Stat
            label={booksOff ? "Books differ" : "Books"}
            value={booksOff ? `KES ${fmtAmt(booksDiff)}` : `KES ${fmtAmt(booksValue)} ✓`}
            tone={booksOff ? "bad" : "neutral"}
            title={booksOff
              ? `The Inventory account (1300) holds KES ${fmtAmt(booksValue)} — KES ${fmtAmt(booksDiff)} ${booksDiff > 0 ? "more" : "less"} than the stock is worth. Tell support.`
              : "The Inventory account (1300) matches the stock value"}
          />
        )}
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-[180px]" placeholder="Product or SKU…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <AppSelect value={location} onChange={(v) => setLocation(v ?? "")} options={locationOptions} placeholder="All locations" clearable compact />
        {(search || location) && <ListToolbar.Button onClick={() => { setSearch(""); setLocation(""); }} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={() => refetch()} icon={FaRedoAlt} variant="outline" iconClassName={isFetching ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
        <ListToolbar.Button onClick={print} icon={FaPrint} variant="outline" disabled={!rows.length}>Print</ListToolbar.Button>
      </ListToolbar>
      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={COLUMNS}
          rows={rows}
          loading={isFetching && !data}
          refreshing={isFetching && !!data}
          tableFixed
          minWidth="720px"
          groupBy={(r) => r.location?.name || "Unknown location"}
          renderGroup={renderGroup}
          empty={search ? "No products match your search." : "No stock on hand."}
          renderRow={renderRow}
          renderFooter={renderFooter}
        />
      </div>
    </InventoryShell>
  );
};

export default InvStockValuation;

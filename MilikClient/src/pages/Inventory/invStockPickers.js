// Pickers and entry-type labels shared by the stock pages (adjustments, movements, transfers, POs).
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { inventoryApi } from "../../services/inventoryApi";

export const ENTRY_TYPES = {
  adjustment: { label: "Count correction", hint: "The shelf count differs from the system. Enter the count, or the change (+ / -)." },
  writeoff:   { label: "Write-off", hint: "Damaged, expired or lost stock. Taken out at the average cost." },
  opening:    { label: "Opening stock", hint: "Stock on hand when you start using Milik for this product or location." },
  return:     { label: "Customer return", hint: "Goods a customer brought back, added back to stock." },
};
export const ENTRY_TYPE_OPTIONS = Object.entries(ENTRY_TYPES).map(([value, t]) => ({ value, label: t.label }));
export const MANUAL_TYPE_CSV = Object.keys(ENTRY_TYPES).join(",");

const EMPTY = []; // one stable empty list: a fresh [] default each render would re-run every memo below
const listOf = (d) => (Array.isArray(d) ? d : d?.data ?? []);

/** Active suppliers, full records (terms, lead time…) — shared cache; the suppliers page refreshes it after a change. */
export const useSupplierList = () => {
  const { data: suppliers = EMPTY } = useQuery({
    queryKey: ["inv-suppliers-ref", "picker"],
    queryFn: async () => listOf(await inventoryApi.listSuppliers({ active: true, limit: 1000 })),
    staleTime: 5 * 60_000,
  });
  return suppliers;
};

/** Extra cost types (Setup → Extra Cost Types), all of them — inactive ones still name old rows. Shares the setup page's refresh key. */
export const useCostTypes = () => {
  const { data = EMPTY } = useQuery({
    queryKey: ["inv-cost-types", "picker"],
    queryFn: async () => listOf(await inventoryApi.listCostTypes()),
    staleTime: 5 * 60_000,
  });
  return data;
};

/** Active suppliers as picker options. */
export const useSuppliers = () => {
  const suppliers = useSupplierList();
  return useMemo(() => suppliers.map((s) => ({ value: s._id, label: s.name })), [suppliers]);
};

/** Low Stock's suggested order: the product's own reorder quantity when set (never less than the
 *  shortfall), otherwise enough to bring stock up to twice the reorder level. */
export const suggestQty = (i) => {
  const own = Number(i.product?.reorderQty || 0);
  if (own > 0) return Math.max(Math.ceil(own), Math.ceil(i.deficit || 0), 1);
  return Math.max(Math.ceil(i.reorderLevel * 2 - i.balance), Math.ceil(i.deficit || 0), 1);
};

const serialIdsOf = (products) => new Set(products.filter((p) => p.serialized && p.trackStock !== false).map((p) => String(p._id)));
/** id → { kind, barcode, sku } of the serial-tracked products (what identifies a unit, and the codes that aren't one). */
const serialInfoOf = (products) => new Map(products.filter((p) => p.serialized && p.trackStock !== false)
  .map((p) => [String(p._id), { kind: p.serialKind || "serial", barcode: p.barcode || "", sku: p.sku || "" }]));

/** Cash / bank accounts money is paid from (supplier payments, extra costs paid on the spot), as picker options. */
export const useCashbookOptions = () => {
  const { data: cashbooks = EMPTY } = useQuery({
    queryKey: ["inv-cashbook-accounts"],
    queryFn: () => inventoryApi.listCashbookAccounts(),
    staleTime: 10 * 60_000,
  });
  return useMemo(() => listOf(cashbooks).map((a) => ({ value: a._id, label: `${a.code} · ${a.name}` })), [cashbooks]);
};

// The lookups below are cached once for the whole app (React Query) and shared by every page that
// shows them, so a dropdown never refetches on mount. The query cache is cleared on a company switch
// (CompanySwitcher), so the keys need no company. Writes invalidate them by key prefix.

/** Active locations, full records — the one shared copy (locations setup refreshes it after a change). */
export const useInvLocationsQuery = () => useQuery({
  queryKey: ["inv-locations-ref"],
  queryFn: async () => listOf(await inventoryApi.listLocations({ active: true })),
  staleTime: 5 * 60_000,
});
export const useInvLocations = () => useInvLocationsQuery().data ?? EMPTY;

/** Active locations as picker options — for pages that need no products (lighter than useStockPickers). */
export const useLocationOptions = () => {
  const locations = useInvLocations();
  const locationOptions = useMemo(() => locations.map((l) => ({ value: l._id, label: l.name })), [locations]);
  return { locations, locationOptions };
};

/** Active product categories (categories setup refreshes it after a change). */
export const useInvCategories = () => {
  const { data = EMPTY } = useQuery({
    queryKey: ["inv-categories-ref"],
    queryFn: async () => listOf(await inventoryApi.listCategories({ active: true })),
    staleTime: 5 * 60_000,
  });
  return data;
};

/** POS settings (VAT-inclusive prices, PINs, receipts…). settingsChanged("inventoryPos") refreshes it. */
export const usePosSettings = ({ enabled = true, staleTime = 5 * 60_000 } = {}) => {
  const { data } = useQuery({
    queryKey: ["inv-pos-settings-ref"],
    queryFn: async () => { const r = await inventoryApi.getPOSSettings(); return r?.data ?? r ?? null; },
    staleTime,
    enabled,
  });
  return data ?? null;
};

/** Active payment methods (till + returns). settingsChanged("paymentMethods") refreshes it. */
export const usePaymentMethods = ({ enabled = true } = {}) => {
  const { data = EMPTY } = useQuery({
    queryKey: ["inv-payment-methods-active"],
    queryFn: async () => listOf(await inventoryApi.listPaymentMethods({ active: true })),
    staleTime: 5 * 60_000,
    enabled,
  });
  return data;
};

/** Locations + stock-tracked products for the pickers (shared cache with the other stock pages). */
export const useStockPickers = () => {
  const locations = useInvLocations();
  const { data: products = EMPTY } = useQuery({
    queryKey: ["inv-products-ref", "picker"],
    queryFn: async () => listOf(await inventoryApi.listProducts({ active: true, limit: 1000 })),
    staleTime: 5 * 60_000,
  });
  const locationOptions = useMemo(() => locations.map((l) => ({ value: l._id, label: l.name })), [locations]);
  const serialIds = useMemo(() => serialIdsOf(products), [products]);
  const serialInfo = useMemo(() => serialInfoOf(products), [products]);
  const trackedOptions = useMemo(() => products.filter((p) => p.trackStock !== false)
    .map((p) => ({ value: p._id, label: p.sku ? `${p.name} · ${p.sku}` : p.name })), [products]);
  return { locations, products, locationOptions, trackedOptions, serialIds, serialInfo };
};

/** Ids of the serial-tracked products (from the shared product cache) — for documents whose lines
 *  don't carry the product's serial switch (purchase orders, transfers, stock takes). */
export const useSerialProductIds = () => useStockPickers().serialIds;

/** id → { kind: serial | imei | dual_imei, barcode, sku } of the serial-tracked products (same shared cache). */
export const useSerialProductInfo = () => useStockPickers().serialInfo;

/** The serials of a product in stock at a location, oldest first (react-query cached per product + location)
 *  → { list: ["SN", …], seconds: { IMEI1: IMEI2 } for dual-SIM phones }. pos: use the till's endpoint (cashier-permitted). */
export const useInStockSerials = (product, location, { pos = false, enabled = true, cashierToken } = {}) =>
  useQuery({
    queryKey: ["inv-serials-in-stock", pos ? "pos" : "stock", product || "", location || ""],
    queryFn: ({ signal }) => (pos ? inventoryApi.posSerials : inventoryApi.serialsInStock)({ product, location }, { signal, cashierToken, full: true })
      .then((d) => ({ list: Array.isArray(d?.data) ? d.data : [], seconds: d?.seconds || null })),
    enabled: enabled && !!product && !!location,
    staleTime: 30_000,
  });

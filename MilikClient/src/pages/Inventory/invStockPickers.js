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

const listOf = (d) => (Array.isArray(d) ? d : d?.data ?? []);

/** Locations + stock-tracked products for the pickers (shared cache with the other stock pages). */
export const useStockPickers = () => {
  const { data: locations = [] } = useQuery({
    queryKey: ["inv-locations-ref"],
    queryFn: async () => listOf(await inventoryApi.listLocations({ active: true })),
    staleTime: 5 * 60_000,
  });
  const { data: products = [] } = useQuery({
    queryKey: ["inv-products-ref", "picker"],
    queryFn: async () => listOf(await inventoryApi.listProducts({ active: true, limit: 1000 })),
    staleTime: 5 * 60_000,
  });
  const locationOptions = useMemo(() => locations.map((l) => ({ value: l._id, label: l.name })), [locations]);
  const trackedOptions = useMemo(() => products.filter((p) => p.trackStock !== false)
    .map((p) => ({ value: p._id, label: p.sku ? `${p.name} · ${p.sku}` : p.name })), [products]);
  return { locations, products, locationOptions, trackedOptions };
};

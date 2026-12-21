import { useEffect, useRef, useState } from 'react';
import api from '../services/api';
import type { DropdownItem } from '../components/ui/Dropdown';

// Searchable unit / buyer picker data for the sales forms: asks the server as you type (30 matches at a
// time) instead of loading the first 200, so it works for projects with any number of units or buyers.
// Same idea as the web's SaleRecordPicker. The picked record keeps its label even when a later search
// no longer contains it.

type Kind = 'listing' | 'buyer';

const PATH: Record<Kind, string> = { listing: '/sale/listings', buyer: '/sale/buyers' };
const toItem: Record<Kind, (r: any) => DropdownItem> = {
  listing: (l) => ({ _id: l._id, label: l.title || l.listingNumber, sublabel: l.listingNumber }),
  buyer: (b) => ({ _id: b._id, label: b.fullName, sublabel: b.buyerNumber }),
};
const PAGE = 30;

export function useSaleRecordSearch(kind: Kind, selectedId: string, { params, enabled = true }: { params?: Record<string, string>; enabled?: boolean } = {}) {
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<DropdownItem[]>([]);
  const [loading, setLoading] = useState(false);
  // Raw records seen so far, so a screen can read e.g. a unit's asking price after a pick
  const seen = useRef(new Map<string, any>());
  const [selected, setSelected] = useState<DropdownItem | null>(null);
  const paramsKey = JSON.stringify(params ?? {});

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const term = search.trim();
    const timer = setTimeout(() => {
      setLoading(true);
      api.get(PATH[kind], { params: { ...JSON.parse(paramsKey), ...(term && { search: term }), limit: PAGE } })
        .then(({ data }) => {
          if (!alive) return;
          const rows = Array.isArray(data?.data) ? data.data : [];
          rows.forEach((r: any) => seen.current.set(String(r._id), r));
          setItems(rows.map(toItem[kind]));
        })
        .catch(() => {})
        .finally(() => { if (alive) setLoading(false); });
    }, term ? 300 : 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [kind, paramsKey, search, enabled]);

  // Label for the chosen record: from what's been seen, else fetched once (e.g. prefilled from a link)
  useEffect(() => {
    if (!selectedId) { setSelected(null); return; }
    const known = seen.current.get(String(selectedId));
    if (known) { setSelected(toItem[kind](known)); return; }
    let alive = true;
    api.get(`${PATH[kind]}/${selectedId}`)
      .then(({ data }) => {
        if (!alive || !data?._id) return;
        seen.current.set(String(data._id), data);
        setSelected(toItem[kind](data));
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [kind, selectedId]);

  return {
    items,
    loading,
    setSearch,
    selectedLabel: selected && String(selected._id) === String(selectedId) ? selected.label : undefined,
    record: (id: string) => seen.current.get(String(id)),
  };
}

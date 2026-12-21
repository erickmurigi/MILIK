// Searchable Property Sales dropdown (sale, unit, buyer or lead) that asks the server as you type, so it
// works for any number of records. Replaces the old "load the first 200" dropdowns. Shows 30 matches at a
// time; the chosen record keeps its label even when it isn't among the current matches.
// onChange gets (value, option) — option carries the kind's extra fields (a unit's asking price, agent…).
import React, { useMemo, useState } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import AppSelect from "../../components/common/AppSelect";
import useDebounce from "../../hooks/useDebounce";
import { SALE_RECORD_KINDS } from "./saleRecordOptions";

const PAGE = 30;

export default function SaleRecordPicker({ kind = "deal", value, onChange, placeholder, params, exclude, ...rest }) {
  const cfg = SALE_RECORD_KINDS[kind];
  const biz = useSelector((s) => s.company?.currentCompany?._id);
  const [search, setSearch] = useState("");
  const term = useDebounce(search.trim(), 300);
  const paramsKey = JSON.stringify(params || {});

  const { data } = useQuery({
    queryKey: ["sale-record-picker", kind, biz, term, paramsKey],
    queryFn: () => cfg.list({ ...JSON.parse(paramsKey), ...(term && { search: term }), limit: PAGE }),
    enabled: !!biz,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
  const options = useMemo(() => {
    const skip = new Set((exclude || []).map(String));
    return (data?.data ?? []).filter((r) => !skip.has(String(r._id))).map(cfg.option);
  }, [data, cfg, exclude]);

  // The chosen record may not be among the current matches; fetch it once for its label
  const inList = !value || options.some((o) => String(o.value) === String(value));
  const { data: chosen } = useQuery({
    queryKey: ["sale-record-option", kind, biz, value],
    queryFn: () => cfg.get(value),
    enabled: !!biz && !!value && !inList,
    staleTime: 10 * 60_000,
  });

  const handleChange = (v) => onChange?.(v, options.find((o) => String(o.value) === String(v)) ?? null);

  return (
    <AppSelect
      value={value}
      onChange={handleChange}
      options={options}
      placeholder={placeholder ?? `Select ${cfg.noun}…`}
      searchable
      onSearchChange={setSearch}
      selectedLabel={chosen ? cfg.option(chosen).label : ""}
      emptyMessage={term ? `No ${cfg.noun} matches` : `No ${cfg.noun}s yet`}
      {...rest}
    />
  );
}

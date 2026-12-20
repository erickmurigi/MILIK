import React, { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { FaChevronDown, FaLayerGroup } from "react-icons/fa";
import ListToolbar from "../../components/common/ListToolbar";
import { saleApi } from "../../services/propertySaleApi";
import { useTerms } from "../../hooks/useTerm";

// Project picker for the report pages and the dashboard. Tick one project (a phase, where a company keeps
// a project per phase) or several for their combined totals; none = everything. `value` is the
// comma-separated id list the reports take as ?projectId= (see projectParam) — so it can live in tab state as a plain string.
const SaleProjectFilter = ({ value = "", onChange }) => {
  const T = useTerms("saleProject");
  const biz = useSelector((s) => s.company?.currentCompany?._id);
  const anchorRef = useRef(null);
  const [open, setOpen] = useState(false);
  const { data } = useQuery({
    queryKey: ["sale-report-projects", biz],
    queryFn: () => saleApi.listProjects({ limit: 200 }),
    enabled: !!biz,
    staleTime: 300_000,
  });
  const projects = useMemo(() => data?.data || [], [data]);
  const picked = useMemo(() => new Set(String(value || "").split(",").filter(Boolean)), [value]);
  if (!projects.length) return null;

  const toggle = (id) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id); else next.add(id);
    onChange([...next].join(","));
  };
  const first = projects.find((p) => picked.has(p._id));
  const label = !picked.size ? `All ${T.saleProject.toLowerCase()}s`
    : picked.size === 1 ? (first?.name || `1 ${T.saleProject.toLowerCase()}`)
    : `${picked.size} ${T.saleProject.toLowerCase()}s combined`;

  return (
    <>
      <ListToolbar.Button ref={anchorRef} icon={FaLayerGroup} variant={picked.size ? "dark" : "outline"} onClick={() => setOpen((o) => !o)}>
        <span className="max-w-[160px] truncate">{label}</span> <FaChevronDown size={7} />
      </ListToolbar.Button>
      <ListToolbar.Menu open={open} onClose={() => setOpen(false)} anchorRef={anchorRef} width="w-64">
        <div className="flex items-center justify-between border-b border-gray-100 bg-slate-50 px-3 py-1.5">
          <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Tick several for combined totals</span>
          {picked.size > 0 && (
            <button type="button" onClick={() => onChange("")} className="text-[10px] font-semibold text-[#F85A00] hover:underline">All</button>
          )}
        </div>
        <div className="max-h-72 overflow-y-auto py-1">
          {projects.map((p) => (
            <label key={p._id} className="flex cursor-pointer items-center gap-2 px-3 py-1 text-xs hover:bg-gray-50">
              <input type="checkbox" checked={picked.has(p._id)} onChange={() => toggle(p._id)} className="accent-[#0B3B2E]" />
              <span className="truncate">{p.name}</span>
              {p.projectNumber && <span className="ml-auto shrink-0 font-mono text-[10px] text-slate-400">{p.projectNumber}</span>}
            </label>
          ))}
        </div>
      </ListToolbar.Menu>
    </>
  );
};

export default SaleProjectFilter;

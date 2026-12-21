import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FaChevronDown, FaChevronRight } from "react-icons/fa";
import MilikTable from "../../components/common/MilikTable";
import { saleApi, fmtKES } from "../../services/propertySaleApi";
import { useTerms } from "../../hooks/useTerm";

// Where the buyers' money this advocate holds in trust went, deal by deal — collected, paid to agents,
// to the owner, to us, used to repay recharged expenses, and still held. One line of totals; the
// per-deal table opens under it.
const FIGURES = [
  { key: "collected", label: "Collected" },
  { key: "paidAgents", label: "Agents" },
  { key: "paidOwner", label: "Owner" },
  { key: "paidAgency", label: "Our commission" },
  { key: "paidExpenses", label: "Expenses repaid" },
  { key: "available", label: "Still held" },
];

const columns = [
  { label: "Deal", width: "12%" },
  { label: "Buyer · Unit" },
  ...FIGURES.map((f) => ({ label: f.label, align: "right", width: "10%" })),
];

const money = (n) => (n ? fmtKES(n) : "—");

const renderRow = (r) => (
  <>
    <td className="truncate px-3 py-1.5 border-r border-gray-100 font-bold text-slate-900">{r.dealNumber}</td>
    <td className="truncate px-3 py-1.5 border-r border-gray-100 normal-case text-slate-900" title={[r.buyer, r.project, r.unit].filter(Boolean).join(" · ")}>
      {r.buyer}<span className="ml-1.5 font-normal text-slate-500">· {[r.project, r.unit].filter(Boolean).join(" ")}</span>
    </td>
    {FIGURES.map((f, i) => (
      <td key={f.key} className={`px-3 py-1.5 text-right tabular-nums ${i < FIGURES.length - 1 ? "border-r border-gray-100 text-slate-700" : "font-bold text-[#0B3B2E]"}`}>{money(r[f.key])}</td>
    ))}
  </>
);

export default function SaleAdvocateTrustPosition({ advocateId }) {
  const T = useTerms("saleAdvocate");
  const [open, setOpen] = useState(false);
  const { data, isFetching } = useQuery({
    queryKey: ["sale-advocate-trust-position", advocateId],
    queryFn: () => saleApi.getAdvocateTrustPosition(advocateId),
    enabled: !!advocateId,
    staleTime: 30_000,
  });
  const rows = data?.data ?? [];
  const totals = data?.totals;
  if (!advocateId || (!isFetching && !rows.length)) return null;

  return (
    <div className="mb-1.5 border border-slate-200 bg-white">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full flex-nowrap items-center gap-2 overflow-x-auto bg-slate-50 px-3 py-1.5 text-left">
        {open ? <FaChevronDown size={9} className="text-slate-500" /> : <FaChevronRight size={9} className="text-slate-500" />}
        <span className="whitespace-nowrap text-[11px] font-black uppercase tracking-wide text-slate-800">{T.saleAdvocate} trust account</span>
        {totals && FIGURES.map((f) => (
          <span key={f.key} className={`whitespace-nowrap border px-1.5 py-0.5 text-[10px] font-bold ${f.key === "available" ? "border-[#0B3B2E] bg-white text-[#0B3B2E]" : "border-slate-200 bg-white text-slate-700"}`}>
            {f.label}: {fmtKES(totals[f.key])}
          </span>
        ))}
      </button>
      {open && (
        <MilikTable
          columns={columns}
          rows={rows}
          rowKey="_id"
          loading={isFetching && rows.length === 0}
          renderRow={renderRow}
          tableFixed
          minWidth={900}
          empty="Nothing collected in trust yet."
        />
      )}
    </div>
  );
}

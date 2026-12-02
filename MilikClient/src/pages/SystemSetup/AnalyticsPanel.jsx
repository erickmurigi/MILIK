import React, { useCallback, useEffect, useMemo, useState } from "react";
import { FaChartLine, FaRedoAlt } from "react-icons/fa";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import AppSelect from "../../components/common/AppSelect";
import Modal from "../../components/common/Modal";
import PaginationBar from "../../components/PaginationBar";
import { useTabState } from "../../hooks/useTabState";
import { adminRequests, getErrorMessage } from "../../utils/requestMethods";
import { fmtDate, fmtDateTime } from "../../utils/dates";

// System Administration → Analytics: which clients actually use Milik, how much, in which modules,
// and who is at risk of leaving, paying for modules they don't use, or ready for more.

const CELL = "px-3 py-1.5 border-r border-gray-100 normal-case";
const LAST_CELL = "px-3 py-1.5 normal-case";
const PAGE_SIZE = 50;
const GREEN = "#0B3B2E";

const Chip = ({ children }) => (
  <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">{children}</span>
);

const FLAG = {
  at_risk: ["At risk", "border-red-200 bg-red-50 text-red-700"],
  unused_modules: ["Unused modules", "border-amber-200 bg-amber-50 text-amber-800"],
  upsell: ["Upsell", "border-emerald-200 bg-emerald-50 text-emerald-700"],
};
const Flag = ({ flag }) => {
  const [label, cls] = FLAG[flag] || [flag, "border-slate-200 bg-slate-50 text-slate-600"];
  return <span className={`mr-1 border px-1 text-[10px] font-bold ${cls}`}>{label}</span>;
};

// status bands carry a word, never colour alone
const scoreBand = (n) => (n >= 70 ? ["Healthy", "border-emerald-200 bg-emerald-50 text-emerald-700"] : n >= 40 ? ["Fair", "border-amber-200 bg-amber-50 text-amber-800"] : ["Low", "border-red-200 bg-red-50 text-red-700"]);
const Score = ({ value }) => {
  const [label, cls] = scoreBand(value);
  return <span className={`inline-block min-w-[64px] border px-1 text-center text-[10px] font-bold tabular-nums ${cls}`}>{value} · {label}</span>;
};

const money = (n) => `KES ${Number(n || 0).toLocaleString("en-KE", { maximumFractionDigits: 0 })}`;
const ago = (date) => {
  if (!date) return "Never";
  const days = Math.floor((Date.now() - new Date(date).getTime()) / 86400000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  return `${days} days ago`;
};

const FILTERS = [
  { value: "at_risk", label: "At risk" },
  { value: "unused_modules", label: "Paying for unused modules" },
  { value: "upsell", label: "Upsell candidates" },
  { value: "idle", label: "No activity 14+ days" },
  { value: "paying", label: "Paying clients" },
];

/** Single-series bar chart: one bar per day, value on hover. No legend (the title names the series).
 * Exported so Overview can reuse the exact same platform-wide trend chart. */
export function DailyBars({ rows, valueKey, label, height = 64 }) {
  const [hover, setHover] = useState(null);
  const max = Math.max(1, ...rows.map((r) => r[valueKey] || 0));
  if (!rows.length) return <p className="text-[11px] text-slate-500">No activity recorded yet.</p>;
  const h = hover != null ? rows[hover] : null;
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between">
        <p className="text-[10px] font-black uppercase tracking-wide text-slate-600">{label}</p>
        <p className="text-[11px] text-slate-700 tabular-nums">
          {h ? <><span className="font-bold text-slate-900">{h[valueKey]}</span> on {fmtDate(h._id)}</> : <>Peak <span className="font-bold text-slate-900">{max}</span></>}
        </p>
      </div>
      <div className="flex items-end gap-[2px] border-b border-slate-300" style={{ height }} onMouseLeave={() => setHover(null)}>
        {rows.map((r, i) => (
          <div key={r._id} className="flex h-full flex-1 cursor-default items-end" onMouseEnter={() => setHover(i)} title={`${fmtDate(r._id)}: ${r[valueKey]}`}>
            <div
              className="w-full rounded-t-[4px]"
              style={{ height: `${Math.max(2, ((r[valueKey] || 0) / max) * 100)}%`, background: GREEN, opacity: hover == null || hover === i ? 1 : 0.45 }}
            />
          </div>
        ))}
      </div>
      <div className="mt-0.5 flex justify-between text-[10px] text-slate-500 tabular-nums">
        <span>{fmtDate(rows[0]._id)}</span>
        <span>{fmtDate(rows[rows.length - 1]._id)}</span>
      </div>
    </div>
  );
}

function CompanyDetail({ row, labels, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    adminRequests.get(`/usage-analytics/companies/${row._id}`)
      .then((res) => { if (alive) setData(res.data); })
      .catch((err) => { if (alive) setError(getErrorMessage(err, "Could not load this company")); });
    return () => { alive = false; };
  }, [row._id]);

  const label = (k) => labels?.[k] || k;
  return (
    <Modal title={`${row.companyName} — usage`} icon={<FaChartLine />} onClose={onClose} extraWide>
      {error && <p className="border-l-4 border-red-500 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">{error}</p>}
      {!data && !error && <p className="text-xs text-slate-500">Loading…</p>}
      {data && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <Score value={row.score} />
            {row.flags.map((f) => <Flag key={f} flag={f} />)}
            <Chip>Active users 30d: {row.activeUsers30} / {row.totalUsers}{row.maxUsers ? ` (licensed ${row.maxUsers})` : ""}</Chip>
            <Chip>Days used 30d: {row.activeDays30}</Chip>
            {row.unusedModules.length > 0 && <Chip>Not opened: {row.unusedModules.map(label).join(", ")}</Chip>}
          </div>

          <div className="border border-slate-200 p-2.5">
            <DailyBars rows={data.daily} valueKey="users" label="Daily active users — last 90 days" />
          </div>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            <div className="border border-slate-200">
              <div className="border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-black uppercase tracking-wide text-slate-800">Modules — 30 days</div>
              <table className="w-full table-fixed text-[11px]">
                <tbody>
                  {data.modules.length === 0 && <tr><td className="px-3 py-1.5 text-slate-500">No activity in 30 days.</td></tr>}
                  {data.modules.map((m) => (
                    <tr key={m._id} className="border-b border-gray-100">
                      <td className="px-3 py-1 font-semibold text-slate-900">{label(m._id)}</td>
                      <td className="px-3 py-1 text-right tabular-nums text-slate-700">{m.requests.toLocaleString()} views</td>
                      <td className="px-3 py-1 text-right tabular-nums text-slate-700">{m.users} user{m.users === 1 ? "" : "s"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {Object.keys(row.workByType || {}).length > 0 && (
                <>
                  <div className="border-y border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-black uppercase tracking-wide text-slate-800">Work done — 30 days</div>
                  <table className="w-full text-[11px]">
                    <tbody>
                      {Object.entries(row.workByType).map(([k, n]) => (
                        <tr key={k} className="border-b border-gray-100"><td className="px-3 py-1 text-slate-800">{k}</td><td className="px-3 py-1 text-right font-bold tabular-nums text-slate-900">{n.toLocaleString()}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </div>

            <div className="border border-slate-200 lg:col-span-2">
              <div className="border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-black uppercase tracking-wide text-slate-800">Users</div>
              <div className="max-h-[360px] overflow-y-auto">
                <table className="w-full table-fixed text-[11px]">
                  <thead className="sticky top-0 bg-white">
                    <tr className="border-b border-slate-200 text-left text-[10px] font-black uppercase tracking-wide text-slate-600">
                      <th className="w-[30%] px-3 py-1">User</th><th className="w-[16%] px-3 py-1">Role</th><th className="w-[16%] px-3 py-1">Last active</th>
                      <th className="w-[12%] px-3 py-1 text-right">Days 30d</th><th className="w-[11%] px-3 py-1 text-right">Changes</th><th className="px-3 py-1">Mostly in</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.users.map((u) => (
                      <tr key={u._id} className="border-b border-gray-100">
                        <td className="truncate px-3 py-1" title={u.email}>
                          <span className="font-semibold text-slate-900">{u.name}</span>
                          {!u.isActive && <span className="ml-1.5 text-[10px] text-slate-500">(inactive)</span>}
                          <span className="block truncate text-[10px] text-slate-500">{u.email}</span>
                        </td>
                        <td className="truncate px-3 py-1 text-slate-700">{u.profile || "—"}</td>
                        <td className={`px-3 py-1 ${u.lastActiveAt ? "text-slate-800" : "font-semibold text-red-700"}`} title={u.lastActiveAt ? fmtDateTime(u.lastActiveAt) : u.lastLogin ? `Last sign-in ${fmtDateTime(u.lastLogin)}` : ""}>{ago(u.lastActiveAt)}</td>
                        <td className="px-3 py-1 text-right tabular-nums">{u.activeDays30}</td>
                        <td className="px-3 py-1 text-right tabular-nums">{u.actions30}</td>
                        <td className="truncate px-3 py-1 text-slate-700">{u.topModule ? label(u.topModule) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

export default function AnalyticsPanel() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useTabState("/system-setup/analytics:search", "");
  const [filter, setFilter] = useTabState("/system-setup/analytics:filter", "");
  const [page, setPage] = useTabState("/system-setup/analytics:page", 1);
  const [pageSize, setPageSize] = useTabState("/system-setup/analytics:pageSize", PAGE_SIZE);
  const [open, setOpen] = useState(null);

  const load = useCallback(async (refresh = false) => {
    setLoading(true);
    try {
      const res = await adminRequests.get("/usage-analytics", { params: refresh ? { refresh: 1 } : {} });
      setData(res.data);
      setError("");
    } catch (err) {
      setError(getErrorMessage(err, "Could not load usage analytics"));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.companies || []).filter((c) => {
      if (!c.live) return false;
      if (q && !`${c.companyName} ${c.companyCode || ""}`.toLowerCase().includes(q)) return false;
      if (!filter) return true;
      if (filter === "idle") return c.idleDays == null || c.idleDays >= 14;
      if (filter === "paying") return ["subscription", "perpetual"].includes(c.plan);
      return c.flags.includes(filter);
    });
  }, [data, search, filter]);

  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, pages);
  const pageRows = rows.slice((safePage - 1) * pageSize, safePage * pageSize);
  const s = data?.summary;
  const labels = useMemo(() => data?.moduleLabels || {}, [data?.moduleLabels]);
  const trackingDays = s?.trackingSince ? Math.floor((Date.now() - Date.parse(`${s.trackingSince}T00:00:00Z`)) / 86400000) + 1 : 0;

  const handleRowClick = useCallback((r) => setOpen(r), []);

  const renderCompanyAnalyticsRow = useCallback((c) => (
    <>
      <td className={`${CELL} truncate`}>
        <span className="font-bold text-slate-900">{c.companyName}</span>
        {c.companyCode && <span className="ml-1.5 font-normal text-slate-500">· {c.companyCode}</span>}
      </td>
      <td className={`${CELL} text-center`}><Score value={c.score} /></td>
      <td className={`${CELL} ${c.idleDays == null || c.idleDays >= 14 ? "font-semibold text-red-700" : "text-slate-700"}`} title={c.lastActiveAt ? fmtDateTime(c.lastActiveAt) : ""}>{ago(c.lastActiveAt)}</td>
      <td className={`${CELL} text-right tabular-nums text-slate-800`}>{c.activeUsers7} · {c.activeUsers30}<span className="text-slate-500"> / {c.totalUsers}{c.maxUsers ? ` (${c.maxUsers})` : ""}</span></td>
      <td className={`${CELL} truncate text-slate-700`} title={c.modulesEnabled.map((k) => `${labels[k] || k}${c.modulesUsed.includes(k) ? "" : " (not opened)"}`).join(", ")}>
        <span className="font-semibold text-slate-900">{c.modulesUsed.length}/{c.modulesEnabled.length}</span>
        <span className="ml-1.5 text-slate-500">{c.modulesUsed.map((k) => labels[k] || k).join(", ")}</span>
      </td>
      <td className={`${CELL} text-right tabular-nums ${c.trendPct == null ? "text-slate-400" : c.trendPct <= -30 ? "font-semibold text-red-700" : c.trendPct >= 20 ? "font-semibold text-emerald-700" : "text-slate-700"}`}>
        {c.trendPct == null ? "—" : `${c.trendPct > 0 ? "▲" : c.trendPct < 0 ? "▼" : ""} ${Math.abs(c.trendPct)}%`}
      </td>
      <td className={`${CELL} text-right tabular-nums text-slate-800`}>{c.work30.toLocaleString()}</td>
      <td className={`${CELL} truncate capitalize text-slate-700`}>{c.plan === "none" ? "Not managed" : c.plan}{c.mrr ? <span className="block text-[10px] normal-case text-slate-500">{money(c.mrr)}/mo</span> : null}</td>
      <td className={`${LAST_CELL} truncate`}>{c.flags.length ? c.flags.map((f) => <Flag key={f} flag={f} />) : <span className="text-slate-400">—</span>}</td>
    </>
  ), [labels]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ListToolbar>
        {s && (
          <>
            <Chip>Active companies 7d: {s.activeCompanies7} / {s.companies}</Chip>
            <Chip>Active users 7d · 30d: {s.activeUsers7} · {s.activeUsers30} / {s.totalUsers}</Chip>
            {s.mrr > 0 && <Chip>Monthly revenue: {money(s.mrr)}</Chip>}
            {s.atRisk > 0 && <Chip>At risk: {s.atRisk}</Chip>}
            {s.upsell > 0 && <Chip>Upsell: {s.upsell}</Chip>}
          </>
        )}
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-52" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Search company…" />
        <AppSelect value={filter} onChange={(v) => { setFilter(v || ""); setPage(1); }} options={FILTERS} placeholder="All companies" clearable compact />
        <ListToolbar.Divider />
        <ListToolbar.Button variant="outline" icon={FaRedoAlt} onClick={() => load(true)} disabled={loading}>{loading ? "Loading…" : "Refresh"}</ListToolbar.Button>
      </ListToolbar>

      {error && <div className="border-b border-red-200 bg-red-50 px-3 py-1.5 text-[11px] text-red-700">{error}</div>}
      {s && trackingDays < 30 && (
        <div className="border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800">
          {s.trackingSince
            ? `Usage tracking started on ${fmtDate(s.trackingSince)} (${trackingDays} day${trackingDays === 1 ? "" : "s"} of data). Scores, trends and "at risk" firm up after 30 days.`
            : "Usage tracking has just started — figures appear as clients use Milik."}
        </div>
      )}

      {data?.daily?.length > 0 && (
        <div className="border-b border-slate-200 px-3 py-2">
          <DailyBars rows={data.daily} valueKey="users" label="Daily active users across all clients — last 30 days" height={48} />
        </div>
      )}

      <MilikTable
        columns={[
          { label: "Company", width: "19%" },
          { label: "Health", align: "center", width: "9%" },
          { label: "Last Active", width: "9%" },
          { label: "Users 7d · 30d", align: "right", width: "10%" },
          { label: "Modules Used", width: "15%" },
          { label: "Trend", align: "right", width: "7%" },
          { label: "Work 30d", align: "right", width: "8%" },
          { label: "Licence", width: "9%" },
          { label: "Flags", width: "14%" },
        ]}
        rows={pageRows}
        loading={loading && pageRows.length === 0}
        empty={data ? "No companies match." : "Loading…"}
        tableFixed
        onRowClick={handleRowClick}
        renderRow={renderCompanyAnalyticsRow}
      />

      <PaginationBar page={safePage} pages={pages} total={rows.length} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} label="companies" />

      {open && <CompanyDetail row={open} labels={labels} onClose={() => setOpen(null)} />}
    </div>
  );
}

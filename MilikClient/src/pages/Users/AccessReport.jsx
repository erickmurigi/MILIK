// Access report: who can do what in this company. Every user and every right they effectively hold,
// worked out by the server with the same check it enforces — so auditors and finance managers get a
// true answer to "who can approve vouchers / reverse receipts / manage users?".
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useSelector } from "react-redux";
import { useSearchParams } from "react-router-dom";
import { toast } from "react-toastify";
import { FaDownload, FaTimes, FaExclamationTriangle, FaSyncAlt } from "react-icons/fa";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import AppSelect from "../../components/common/AppSelect";
import { adminRequests } from "../../utils/requestMethods";
import { selectCurrentCompany, selectCurrentUser } from "../../redux/selectors";
import { useTabState } from "../../hooks/useTabState";
import useDebounce from "../../hooks/useDebounce";

const MODULE_NAMES = {
  propertyManagement: "Property Management", accounts: "Accounting", propertySale: "Property Sales", inventory: "Inventory",
  carwash: "Car Wash", hr: "Human Resource", clients: "Contract Management", legal: "Legal",
};
const CELL = "px-3 py-1 border-r border-gray-100 whitespace-nowrap";
const humanize = (key = "") => {
  const words = String(key).replace(/^(inv|pos|sale|carwash|client|legal|hr)-?(?=[A-Za-z])/i, (m) => `${m.replace(/-$/, "")} `)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const rightLabel = (r) => `${humanize(r.resource)}: ${humanize(r.action).toLowerCase()}`;
const areaLabel = (r) => (r.moduleKey ? MODULE_NAMES[r.moduleKey] || humanize(r.moduleKey) : "Company");
const fmtDate = (v) => (v ? new Date(v).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "Never");
const statusOf = (u) => (u.locked ? "Locked" : u.isActive ? "Active" : "Inactive");
const STATUS_TONE = { Active: "border-emerald-200 bg-emerald-50 text-emerald-700", Locked: "border-amber-200 bg-amber-50 text-amber-700", Inactive: "border-red-200 bg-red-50 text-red-700" };
const csvCell = (v) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

// One user's rights, grouped by area, sensitive ones marked.
const UserRightsDialog = ({ user, rights, onClose }) => {
  const groups = useMemo(() => {
    const map = new Map();
    user.allowed.forEach((i) => {
      const r = rights[i];
      if (!r) return;
      const area = areaLabel(r);
      if (!map.has(area)) map.set(area, []);
      map.get(area).push(r);
    });
    return [...map.entries()];
  }, [user, rights]);
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-950/45 px-4 backdrop-blur-[2px]" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="flex max-h-[80vh] w-full max-w-2xl flex-col border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 bg-[#0B3B2E] px-4 py-2.5 text-white">
          <h3 className="min-w-0 truncate text-sm font-black uppercase tracking-wide">{user.name} — rights</h3>
          <button type="button" onClick={onClose} className="text-white/70 hover:text-white"><FaTimes size={13} /></button>
        </div>
        <div className="border-b border-slate-200 px-4 py-2 text-[11px] text-slate-600">
          {user.email} · {user.profile || "—"} · {statusOf(user)}
          {user.adminAccess && <b className="ml-1 text-[#F85A00]">· Company admin (every right)</b>}
          {user.propertyCount > 0 && <span> · limited to {user.propertyCount} propert{user.propertyCount === 1 ? "y" : "ies"}</span>}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
          {groups.length === 0 && <div className="py-6 text-center text-[11px] text-slate-400">No rights in this company.</div>}
          {groups.map(([area, list]) => (
            <div key={area} className="mb-2">
              <div className="mb-1 text-[9px] font-black uppercase tracking-[0.18em] text-slate-400">{area}</div>
              <div className="flex flex-wrap gap-1">
                {list.map((r) => (
                  <span key={r.key} className={`border px-1.5 py-0.5 text-[10px] font-semibold ${r.sensitive ? "border-[#F85A00]/40 bg-[#F85A00]/[0.06] text-[#B84300]" : "border-slate-200 text-slate-700"}`}>
                    {rightLabel(r)}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

const AccessReport = () => {
  const currentUser = useSelector(selectCurrentUser);
  const currentCompany = useSelector(selectCurrentCompany);
  const [params] = useSearchParams();
  const isSystemAdmin = Boolean(currentUser?.isSystemAdmin || currentUser?.superAdminAccess);
  // Milik admins can open any company's report (?company=); everyone else sees their current company.
  const companyId = (isSystemAdmin && params.get("company")) || currentCompany?._id || "";

  const [rightKey, setRightKey] = useTabState("/users/access-report:right", "");
  const [sensitiveOnly, setSensitiveOnly] = useTabState("/users/access-report:sensitive", false);
  const [search, setSearch] = useTabState("/users/access-report:search", "");
  const debouncedSearch = useDebounce(search, 250);
  const [refreshKey, setRefreshKey] = useState(0);
  const requestKey = `${companyId}:${refreshKey}`;
  const [result, setResult] = useState({ key: null, data: null });
  const loading = result.key !== requestKey;
  const [openUser, setOpenUser] = useState(null);

  useEffect(() => {
    if (!companyId) return undefined;
    let cancelled = false;
    adminRequests.get("/users/access-report", { params: { companyId } })
      .then(({ data }) => { if (!cancelled) setResult({ key: requestKey, data }); })
      .catch((error) => {
        if (cancelled) return;
        setResult({ key: requestKey, data: null });
        toast.error(error?.response?.data?.message || "Failed to load the access report");
      });
    return () => { cancelled = true; };
  }, [companyId, requestKey]);

  const rights = useMemo(() => result.data?.rights || [], [result.data]);
  const allUsers = useMemo(() => result.data?.users || [], [result.data]);
  const sensitiveIndexes = useMemo(() => new Set(rights.flatMap((r, i) => (r.sensitive ? [i] : []))), [rights]);
  const rightIndex = useMemo(() => rights.findIndex((r) => r.key === rightKey), [rights, rightKey]);

  const rows = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return allUsers
      .map((u) => ({ ...u, sensitive: u.allowed.filter((i) => sensitiveIndexes.has(i)) }))
      .filter((u) => (rightIndex < 0 || u.allowed.includes(rightIndex))
        && (!sensitiveOnly || u.sensitive.length > 0)
        && (!q || `${u.name} ${u.email} ${u.profile}`.toLowerCase().includes(q)));
  }, [allUsers, sensitiveIndexes, rightIndex, sensitiveOnly, debouncedSearch]);

  const rightOptions = useMemo(() => rights.map((r) => ({
    value: r.key, label: `${rightLabel(r)}${r.sensitive ? " ⚠" : ""}`, description: areaLabel(r),
  })), [rights]);

  const counts = useMemo(() => ({
    users: allUsers.length,
    admins: allUsers.filter((u) => u.adminAccess).length,
    sensitive: allUsers.filter((u) => u.allowed.some((i) => sensitiveIndexes.has(i))).length,
  }), [allUsers, sensitiveIndexes]);

  // One row per user per right — the shape auditors filter and pivot in Excel.
  const exportCsv = useCallback(() => {
    const lines = [["User", "Email", "Role", "Status", "Company admin", "Area", "Right", "Sensitive", "Last sign-in"]];
    rows.forEach((u) => {
      const list = rightIndex >= 0 ? [rightIndex] : u.allowed;
      list.forEach((i) => {
        const r = rights[i];
        if (r) lines.push([u.name, u.email, u.profile, statusOf(u), u.adminAccess ? "Yes" : "No", areaLabel(r), rightLabel(r), r.sensitive ? "Yes" : "No", fmtDate(u.lastLogin)]);
      });
    });
    const excelUtf8Marker = String.fromCharCode(0xfeff); // so Excel reads names with accents correctly
    const blob = new Blob([excelUtf8Marker + lines.map((l) => l.map(csvCell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `access-report-${(result.data?.company?.companyName || "company").replace(/\W+/g, "-").toLowerCase()}-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }, [rows, rights, rightIndex, result.data]);

  const renderRow = useCallback((u) => {
    const status = statusOf(u);
    const modules = Object.entries(u.moduleAccess || {}).filter(([, v]) => v === "Full access" || v === "View only");
    return (
      <>
        <td className={CELL}>
          <span className="font-bold text-slate-900">{u.name}</span>
          <span className="ml-1.5 text-slate-500">· {u.email}</span>
        </td>
        <td className={`${CELL} text-slate-700`}>{u.profile || "—"}</td>
        <td className={CELL}><span className={`border px-1.5 py-0.5 text-[10px] font-bold ${STATUS_TONE[status]}`}>{status}</span></td>
        <td className={`${CELL} truncate text-slate-700`}>
          {u.adminAccess
            ? <b className="text-[#F85A00]">Company admin</b>
            : modules.length ? modules.map(([k, v]) => `${humanize(k)} (${v === "Full access" ? "full" : "view"})`).join(", ") : "No modules"}
        </td>
        <td className={`${CELL} text-right tabular-nums`}>
          <span className={u.sensitive.length ? "font-bold text-[#B84300]" : "text-slate-400"}>{u.sensitive.length}</span>
          <span className="text-slate-400"> / {u.allowed.length}</span>
        </td>
        <td className={`${CELL} text-slate-700`}>{u.adminAccess || !u.propertyCount ? "All" : `${u.propertyCount} selected`}</td>
        <td className={`${CELL} border-r-0 text-slate-600`}>{fmtDate(u.lastLogin)}</td>
      </>
    );
  }, []);

  return (
    <DashboardLayout lockContentScroll>
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-slate-50 p-2">
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          <ListToolbar>
            <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">{counts.users} users</span>
            <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">{counts.admins} company admins</span>
            <span className="shrink-0 border border-[#F85A00]/30 bg-[#F85A00]/[0.06] px-1.5 py-0.5 text-[10px] font-bold text-[#B84300]">{counts.sensitive} with sensitive rights</span>
            <ListToolbar.Divider />
            <div className="w-72 shrink-0">
              <AppSelect value={rightKey || null} onChange={(v) => setRightKey(v ?? "")} options={rightOptions} placeholder="Who can… (choose a right)" searchable clearable compact />
            </div>
            <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-slate-700">
              <input type="checkbox" checked={sensitiveOnly} onChange={(e) => setSensitiveOnly(e.target.checked)} className="h-3 w-3 accent-[#0B3B2E]" />
              Sensitive rights only
            </label>
            <ListToolbar.Input width="w-48" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search user…" />
            <ListToolbar.Divider />
            <ListToolbar.Button icon={FaSyncAlt} variant="outline" onClick={() => setRefreshKey((k) => k + 1)} disabled={loading}>Refresh</ListToolbar.Button>
            <ListToolbar.Button icon={FaDownload} variant="outline" onClick={exportCsv} disabled={loading || !rows.length} title="One row per user and right — ready for Excel">
              Export
            </ListToolbar.Button>
          </ListToolbar>

          <div className="flex items-center gap-2 border border-slate-200 bg-white px-3 py-1.5 text-[11px] text-slate-600">
            <FaExclamationTriangle className="shrink-0 text-[#F85A00]" />
            {rightIndex >= 0
              ? <span><b className="text-slate-900">{rows.length}</b> {rows.length === 1 ? "person" : "people"} in {result.data?.company?.companyName || "this company"} can <b className="text-slate-900">{rightLabel(rights[rightIndex])}</b>{rights[rightIndex].sensitive ? " — a sensitive right" : ""}.</span>
              : <span>Rights shown are what each person can actually do, decided exactly as Milik enforces them. <b>Sensitive</b> rights delete, reverse, approve, pay out or close records, or manage users and settings. Click a person to see all their rights.</span>}
          </div>

          <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white">
            <MilikTable
              columns={[
                { label: "User" },
                { label: "Role", width: "11%" },
                { label: "Status", width: "8%" },
                { label: "Access", width: "26%" },
                { label: "Sensitive / all rights", align: "right", width: "11%" },
                { label: "Properties", width: "8%" },
                { label: "Last sign-in", width: "9%" },
              ]}
              rows={rows}
              rowKey="_id"
              loading={loading && !result.data}
              empty={allUsers.length ? "Nobody matches these filters." : "No users in this company."}
              tableFixed
              renderRow={renderRow}
              onRowClick={setOpenUser}
            />
          </div>
        </div>
      </div>
      {openUser && <UserRightsDialog user={openUser} rights={rights} onClose={() => setOpenUser(null)} />}
    </DashboardLayout>
  );
};

export default AccessReport;

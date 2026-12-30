import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTabState } from "../../hooks/useTabState";
import { useDispatch, useSelector } from "react-redux";
import { useLocation, useNavigate } from "react-router-dom";
import {
  FaCog,
  FaDownload,
  FaEdit,
  FaEllipsisV,
  FaEraser,
  FaExclamationTriangle,
  FaEye,
  FaGlobeAfrica,
  FaKey,
  FaLock,
  FaLockOpen,
  FaPlus,
  FaRedoAlt,
  FaShieldAlt,
  FaTimes,
  FaTrash,
  FaUserPlus,
  FaUsers,
} from "react-icons/fa";
import { toast } from "react-toastify";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import MilikConfirmDialog from "../../components/Modals/MilikConfirmDialog";
import CompanyDataResetModal from "./CompanyDataResetModal";
import LicencesPanel from "./LicencesPanel";
import SecurityPanel from "./SecurityPanel";
import HealthPanel from "./HealthPanel";
import AnalyticsPanel, { DailyBars } from "./AnalyticsPanel";
import { computeHealthIssues } from "../../utils/platformHealthIssues";
import {
  deleteUser,
  getCompanies,
  resetUserPassword,
  switchCompany,
  toggleCompanyLock,
  toggleUserLock,
} from "../../redux/apiCalls";
import { getCompanyOperatingModeLabel, getEnabledCompanyModuleKeys } from "../../utils/companyModules";
import { selectCurrentUser, selectAllCompanies, selectCompanyIsFetching, selectUserMutationVersion } from "../../redux/selectors";
import AppSelect from "../../components/common/AppSelect";
import StatusBadge, { DEFAULT_STATUS_MAP } from "../../components/common/StatusBadge";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import { fmtDate, fmtDateTime } from "../../utils/dates";
import PaginationBar from "../../components/PaginationBar";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import { adminRequests } from "../../utils/requestMethods";
import { startViewAsSession } from "../../utils/viewAsSession";
import { confirmLeave, dirtyPaths } from "../../utils/unsavedChanges";
import { completeLogin } from "../../redux/apiCalls";
import { persistor } from "../../redux/store";
import { deleteCompanySuccess } from "../../redux/companiesRedux";
import MilikLoader from "../../components/common/MilikLoader";
import { assignmentIsCustom } from "../../utils/userProfileAssignment";

// System Administration (Milik admins only). Sections are chosen from the navbar's System Admin
// menu (/system-setup/<section>), so the page carries no banner or tab bar of its own — each
// section opens straight on its toolbar, like every other list page.

const DEFAULT_PAGE_SIZE = 50;
const SECTION_ALIASES = { rights: "users", database: "overview", sessions: "setup", trials: "setup" };
const VALID_SECTIONS = ["overview", "companies", "licences", "users", "setup", "audit", "security", "health", "analytics"];

const CELL = "px-3 py-1.5 border-r border-gray-100 normal-case";
const LAST_CELL = "px-3 py-1.5 normal-case";
const ICON_BTN = "p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900";
const DANGER_BTN = "p-1 text-red-600 hover:bg-red-50 hover:text-red-800";

// Statuses this page uses that the shared badge map doesn't cover.
const STATUS_MAP = {
  ...DEFAULT_STATUS_MAP,
  locked:    "border-red-200 bg-red-50 text-red-700",
  demo:      "border-blue-200 bg-blue-50 text-blue-700",
  critical:  "border-red-200 bg-red-50 text-red-700",
  important: "border-amber-200 bg-amber-50 text-amber-700",
  info:      "border-slate-200 bg-slate-50 text-slate-500",
};
const Status = ({ status }) => <StatusBadge status={status} map={STATUS_MAP} />;

const normalizeId = (value) => {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (typeof value === "object" && value._id) return String(value._id);
  return String(value);
};

const normalizeText = (value) => String(value ?? "").trim().toLowerCase();
const userName = (user = {}) => `${user?.surname || ""} ${user?.otherNames || ""}`.trim() || user?.email || "User";
const paginate = (rows, page, pageSize) => {
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, pages);
  return { pages, safePage, pageRows: rows.slice((safePage - 1) * pageSize, safePage * pageSize) };
};

const isCompanyActive = (company = {}) => {
  if (company?.locked) return false;
  const s = normalizeText(company?.accountStatus);
  if (["inactive", "disabled", "suspended", "archived"].includes(s)) return false;
  if (s) return true;
  if (typeof company?.isActive === "boolean") return company.isActive;
  return true;
};

const getCompanyStatusLabel = (company = {}) => {
  if (company?.locked) return "Locked";
  if (!isCompanyActive(company)) return "Inactive";
  return company?.accountStatus || "Active";
};

const getUserAssignedCompanyIds = (user = {}) => {
  const ids = new Set();
  (Array.isArray(user?.companyAssignments) ? user.companyAssignments : []).forEach((a) => { const id = normalizeId(a?.company || a); if (id) ids.add(id); });
  (Array.isArray(user?.accessibleCompanies) ? user.accessibleCompanies : []).forEach((c) => { const id = normalizeId(c); if (id) ids.add(id); });
  [user?.primaryCompany, user?.company].forEach((c) => { const id = normalizeId(c); if (id) ids.add(id); });
  return Array.from(ids);
};

const getPrimaryCompanyName = (user = {}, companyMap = new Map()) => {
  const primaryId = normalizeId(user?.primaryCompany || user?.company);
  if (primaryId && companyMap.has(primaryId)) return companyMap.get(primaryId)?.companyName || "-";
  if (typeof user?.company === "object" && user?.company?.companyName) return user.company.companyName;
  if (typeof user?.primaryCompany === "object" && user?.primaryCompany?.companyName) return user.primaryCompany.companyName;
  return "-";
};

const getUserRoleLabel = (user = {}, companyMap = new Map()) => {
  if (user?.superAdminAccess || user?.isSystemAdmin) return "Milik Admin";
  if (user?.adminAccess) return "Company Admin";
  if (user?.setupAccess || user?.companySetupAccess) return "Setup Access";
  if (user?.profile) {
    // rights changed by hand away from the profile in any company we can see
    const custom = (user.companyAssignments || []).some((a) => assignmentIsCustom(user.profile, a, companyMap.get(normalizeId(a?.company))));
    return custom ? `Custom (${user.profile})` : user.profile;
  }
  return "User";
};

const getUserStatusLabel = (user = {}) => (user?.locked ? "Locked" : user?.isActive === false ? "Inactive" : "Active");

const evaluateCompanySetup = (company = {}, userCount = 0) => {
  const enabledModules = getEnabledCompanyModuleKeys(company);
  const emailProfiles = company?.communication?.emailProfiles || [];
  const smsProfiles = company?.communication?.smsProfiles || [];
  // any collection channel counts: M-Pesa paybill or a Co-op / KCB / Equity bank config
  const pi = company?.paymentIntegration || {};
  const hasPaymentSetup = Boolean(pi.mpesaPaybill?.shortCode)
    || ["mpesaPaybills", "coopB2BConfigs", "kcbB2BConfigs", "equityB2BConfigs"].some((key) => Array.isArray(pi[key]) && pi[key].length > 0);
  // Payments and Email/SMS can be marked "not needed" for a company (System Admin → Setup):
  // they then drop out of the score instead of counting against it.
  const notNeeded = company?.setupNotNeeded || {};
  const checks = [
    { label: "Company profile", ok: Boolean(company?.companyName && (company?.email || company?.phoneNo) && company?.postalAddress) },
    { label: "Operating model", ok: Boolean(company?.companyMode) },
    { label: "Modules", ok: enabledModules.length > 0 },
    { label: "Payments", ok: hasPaymentSetup, skip: Boolean(notNeeded.payments) },
    { label: "Email/SMS", ok: emailProfiles.length > 0 || smsProfiles.length > 0, skip: Boolean(notNeeded.messaging) },
    { label: "Users", ok: userCount > 0 },
  ];
  const counted = checks.filter((c) => !c.skip);
  const score = Math.round((counted.filter((c) => c.ok).length / counted.length) * 100);
  return {
    score,
    missing: counted.filter((c) => !c.ok).map((c) => c.label),
    notNeeded: checks.filter((c) => c.skip).map((c) => c.label),
    enabledModules,
  };
};

// ─── Small shared pieces ──────────────────────────────────────────────────────
const Chip = ({ children }) => (
  <span className="shrink-0 whitespace-nowrap border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">{children}</span>
);

// Readiness colors carry meaning (ready / in progress / needs work), so they stay; corners stay square.
const ReadinessBar = ({ score }) => {
  const tone = score >= 80 ? ["bg-emerald-500", "text-emerald-700"] : score >= 50 ? ["bg-amber-400", "text-amber-700"] : ["bg-rose-500", "text-rose-700"];
  return (
    <div className="flex items-center gap-1.5">
      <div className="h-1.5 w-16 overflow-hidden bg-slate-200"><div className={`h-full ${tone[0]}`} style={{ width: `${score}%` }} /></div>
      <span className={`text-[10px] font-bold tabular-nums ${tone[1]}`}>{score}%</span>
    </div>
  );
};

// Overflow menu for a row's less-used actions — keeps the actions column to a few icons.
const RowMenu = ({ items }) => {
  const [open, setOpen] = useState(false);
  const btnRef = useRef(null);
  return (
    <>
      <button ref={btnRef} type="button" onClick={() => setOpen((v) => !v)} className={ICON_BTN} title="More actions"><FaEllipsisV size={12} /></button>
      <ListToolbar.Menu open={open} onClose={() => setOpen(false)} anchorRef={btnRef} width="w-44">
        {items.map((item) => (
          <ListToolbar.MenuItem
            key={item.label}
            icon={item.icon}
            className={item.danger ? "text-red-600" : ""}
            onClick={() => { setOpen(false); item.onClick(); }}
          >
            {item.label}
          </ListToolbar.MenuItem>
        ))}
      </ListToolbar.Menu>
    </>
  );
};

// Section box for the overview lists — same header bar as form Sections.
const Panel = ({ title, children }) => (
  <div className="flex min-h-0 flex-col border border-slate-200 bg-white">
    <div className="border-b border-slate-200 bg-slate-50 px-3 py-1.5">
      <h3 className="text-[11px] font-black uppercase tracking-wide text-slate-800">{title}</h3>
    </div>
    <div className="divide-y divide-gray-100">{children}</div>
  </div>
);

const PanelRow = ({ primary, secondary, right }) => (
  <div className="flex items-center gap-2 px-3 py-1.5 text-[11px] hover:bg-[#EBF5EF]">
    <div className="min-w-0 flex-1 truncate">
      <span className="font-semibold text-slate-900">{primary}</span>
      {secondary && <span className="ml-1.5 text-slate-500">· {secondary}</span>}
    </div>
    <div className="flex shrink-0 items-center gap-1.5">{right}</div>
  </div>
);

const PanelEmpty = ({ children }) => <div className="px-3 py-4 text-center text-[11px] text-slate-500">{children}</div>;

const LinkBtn = ({ onClick, children }) => (
  <button type="button" onClick={onClick} className="text-[10px] font-bold text-[#0B3B2E] hover:underline">{children}</button>
);

const RefreshButton = ({ onRefresh, busy }) => (
  <ListToolbar.Button icon={FaRedoAlt} variant="outline" onClick={onRefresh} disabled={busy}>{busy ? "Refreshing…" : "Refresh"}</ListToolbar.Button>
);

// ─── Overview ─────────────────────────────────────────────────────────────────
// A KPI tile for the summary row — bigger and bolder than a toolbar Chip, since these are the
// headline numbers the page opens with, not secondary context.
const Tile = ({ label, value, tone }) => (
  <div className="border border-slate-200 bg-white px-3 py-2">
    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{label}</p>
    <p className={`text-base font-black tabular-nums ${tone === "bad" ? "text-red-700" : tone === "warn" ? "text-amber-700" : "text-slate-900"}`}>{value}</p>
  </div>
);

const SEVERITY_RANK = { critical: 2, important: 1, info: 0 };

// Overview is the rollup of every other section (Companies/Licences/Security/Health/Analytics/
// Audit), not a standalone list — it answers "what needs me right now" by pulling the one most
// important signal from each, with a link to go deeper. One extra read each of /platform-health
// and /usage-analytics (already computed for the Health and Analytics tabs) plus the same
// /audit-logs the Audit tab uses — no new backend endpoints.
const OverviewPanel = ({ companies, userTotal, companyReadiness, companyUserCounts, onAddCompany, onAddUser, onOpenWorkspace, onRefresh, busy, navigate }) => {
  const [platformData, setPlatformData] = useState(null);
  const [usageData, setUsageData] = useState(null);
  const [activity, setActivity] = useState([]);
  const [loadingExtra, setLoadingExtra] = useState(true);

  // No synchronous setState at the top: the mount effect below only starts this promise chain,
  // every setState happens inside a .then()/.finally() callback once the fetch actually settles.
  // force=true (the manual Refresh button) bypasses both backends' short caches, same as Health's
  // and Analytics' own Refresh buttons already do — a passive mount/tab-switch is happy to read them.
  const fetchExtra = useCallback((force = false) => (
    Promise.allSettled([
      adminRequests.get("/platform-health", { params: force ? { refresh: 1 } : {} }),
      adminRequests.get("/usage-analytics", { params: force ? { refresh: 1 } : {} }),
      adminRequests.get("/audit-logs", { params: { companyId: "all", category: "all", severity: "all", limit: 50 } }),
    ]).then(([health, usage, audit]) => {
      if (health.status === "fulfilled") setPlatformData(health.value.data);
      if (usage.status === "fulfilled") setUsageData(usage.value.data);
      if (audit.status === "fulfilled") {
        const logs = (Array.isArray(audit.value.data?.logs) ? audit.value.data.logs : [])
          .slice()
          .sort((a, b) => (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0) || new Date(b.createdAt) - new Date(a.createdAt))
          .slice(0, 12);
        setActivity(logs);
      }
    }).finally(() => setLoadingExtra(false))
  ), []);

  useEffect(() => { fetchExtra(); }, [fetchExtra]);

  const refreshExtra = () => { setLoadingExtra(true); fetchExtra(true); };

  const healthIssues = useMemo(() => computeHealthIssues(platformData), [platformData]);
  const usageSummary = usageData?.summary;

  const { activeCount, attention, recentCompanies } = useMemo(() => {
    let activeCount = 0;
    const attention = [];
    for (const c of companies) {
      if (isCompanyActive(c)) activeCount++;
      if (!c?.isLicenceProvider && (companyReadiness.get(normalizeId(c))?.score || 0) < 80) attention.push(c);
    }
    attention.sort((a, b) => (companyReadiness.get(normalizeId(a))?.score || 0) - (companyReadiness.get(normalizeId(b))?.score || 0));
    const recentCompanies = [...companies].sort((a, b) => new Date(b?.createdAt || 0) - new Date(a?.createdAt || 0)).slice(0, 10);
    return { activeCount, attention, recentCompanies };
  }, [companies, companyReadiness]);

  // "Needs attention" = things that cost money or a client: licences in grace/suspended (platform
  // health) and companies at risk from low usage (analytics). Setup gaps live on the Setup tab.
  const attentionQueue = useMemo(() => {
    const rows = [];
    (platformData?.licences?.attention || []).forEach((c) => {
      rows.push({
        key: `licence-${c._id}`,
        label: c.companyName,
        reason: `Licence ${c.licence?.status || "needs attention"}${c.licence?.statusReason ? ` — ${c.licence.statusReason}` : ""}`,
        action: () => navigate("/system-setup/licences"),
        actionLabel: "Licences",
      });
    });
    (usageData?.companies || []).filter((c) => c.flags?.includes("at_risk")).slice(0, 5).forEach((c) => {
      rows.push({ key: `risk-${c._id}`, label: c.companyName, reason: "At risk — low recent usage", action: () => navigate("/system-setup/analytics"), actionLabel: "Analytics" });
    });
    return rows;
  }, [platformData, usageData, navigate]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar>
        <Chip>Companies: {companies.length}</Chip>
        <Chip>Active: {activeCount}</Chip>
        <Chip>Needs setup: {attention.length}</Chip>
        <Chip>Users: {userTotal ?? "…"}</Chip>
        <ListToolbar.Divider />
        <RefreshButton onRefresh={() => { onRefresh(); refreshExtra(); }} busy={busy || loadingExtra} />
        <ListToolbar.Divider />
        <ListToolbar.Button icon={FaUserPlus} variant="outline" onClick={onAddUser}>Add User</ListToolbar.Button>
        <ListToolbar.Button icon={FaPlus} onClick={onAddCompany}>Register Company</ListToolbar.Button>
      </ListToolbar>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-slate-50 p-2">
        <div className={`flex items-center justify-between gap-2 border px-3 py-1.5 text-[11px] font-bold ${!platformData ? "border-slate-200 bg-white text-slate-500" : healthIssues.length ? "border-amber-200 bg-amber-50 text-amber-800" : "border-emerald-200 bg-emerald-50 text-emerald-700"}`}>
          <span>{!platformData ? "Checking platform health…" : healthIssues.length ? `Needs attention — ${healthIssues.map(([, t]) => t).join(" · ")}` : "All systems operational"}</span>
          {platformData && <LinkBtn onClick={() => navigate("/system-setup/health")}>View Health</LinkBtn>}
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          <Tile label="Active companies (7d)" value={usageSummary ? `${usageSummary.activeCompanies7} / ${usageSummary.companies}` : "…"} />
          <Tile label="Active users (7d · 30d)" value={usageSummary ? `${usageSummary.activeUsers7} · ${usageSummary.activeUsers30}` : "…"} />
          <Tile label="Monthly revenue" value={usageSummary ? `KES ${Number(usageSummary.mrr || 0).toLocaleString()}` : "…"} />
          <Tile label="At risk" value={usageSummary ? (usageSummary.atRisk || 0) : "…"} tone={usageSummary?.atRisk ? "bad" : undefined} />
          <Tile label="Upsell candidates" value={usageSummary ? (usageSummary.upsell || 0) : "…"} tone={usageSummary?.upsell ? "warn" : undefined} />
          <Tile label="Needs setup" value={attention.length} tone={attention.length ? "warn" : undefined} />
        </div>

        {usageData?.daily?.length > 0 && (
          <div className="border border-slate-200 bg-white p-2.5">
            <DailyBars rows={usageData.daily} valueKey="users" label="Daily active users across all clients — last 30 days" height={48} />
          </div>
        )}

        <div className="grid gap-2 xl:grid-cols-3">
          <Panel title={`Needs attention (${attentionQueue.length})`}>
            {attentionQueue.length ? attentionQueue.map((row) => (
              <PanelRow key={row.key} primary={row.label} secondary={row.reason} right={<LinkBtn onClick={row.action}>{row.actionLabel}</LinkBtn>} />
            )) : <PanelEmpty>Nothing needs attention right now.</PanelEmpty>}
          </Panel>

          <Panel title="Recently registered companies">
            {recentCompanies.length ? recentCompanies.map((company) => (
              <PanelRow
                key={company._id}
                primary={company.companyName}
                secondary={`${fmtDate(company.createdAt)} · ${companyUserCounts.get(normalizeId(company)) || 0} users`}
                right={<><Status status={getCompanyStatusLabel(company)} /><LinkBtn onClick={() => onOpenWorkspace(company)}>Open</LinkBtn></>}
              />
            )) : <PanelEmpty>No companies yet.</PanelEmpty>}
          </Panel>

          <Panel title="Recent activity">
            {activity.length ? activity.map((log) => (
              <PanelRow
                key={log._id || `${log.action}-${log.createdAt}`}
                primary={log.message}
                secondary={`${fmtDateTime(log.createdAt)}${log.actorName ? ` · ${log.actorName}` : ""}`}
                right={<Status status={log.severity === "critical" ? "Critical" : log.severity === "important" ? "Important" : "Info"} />}
              />
            )) : <PanelEmpty>{loadingExtra ? "Loading…" : "No recent activity."}</PanelEmpty>}
          </Panel>
        </div>
      </div>
    </div>
  );
};

// ─── Companies ────────────────────────────────────────────────────────────────
const CompaniesPanel = ({ companies, companyReadiness, companyUserCounts, pendingId, isFetching, onRefresh, onAddCompany, onEditCompany, onDeleteCompany, onResetCompanyData, onToggleCompanyLock, onOpenCompanySetup, onOpenOperationalSettings, onOpenWorkspace, onManageUsers }) => {
  const [search, setSearch] = useTabState("/system-setup/companies:search", "");
  const [statusFilter, setStatusFilter] = useTabState("/system-setup/companies:statusFilter", "all");
  const [modeFilter, setModeFilter] = useTabState("/system-setup/companies:modeFilter", "all");
  const [page, setPage] = useTabState("/system-setup/companies:page", 1);
  const [pageSize, setPageSize] = useTabState("/system-setup/companies:pageSize", DEFAULT_PAGE_SIZE);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return companies.filter((company) => {
      const readiness = companyReadiness.get(normalizeId(company));
      const haystack = [company?.companyName, company?.companyCode, company?.registrationNo, company?.email, company?.town, company?.country].filter(Boolean).join(" ").toLowerCase();
      const matchesSearch = !needle || haystack.includes(needle);
      const matchesStatus = statusFilter === "all"
        || (statusFilter === "attention" && (readiness?.score || 0) < 80)
        || normalizeText(getCompanyStatusLabel(company)) === normalizeText(statusFilter);
      const matchesMode = modeFilter === "all" || normalizeText(getCompanyOperatingModeLabel(company?.companyMode)) === normalizeText(modeFilter);
      return matchesSearch && matchesStatus && matchesMode;
    });
  }, [companies, companyReadiness, modeFilter, search, statusFilter]);

  const activeCount = useMemo(() => filtered.filter(isCompanyActive).length, [filtered]);
  const { pages, safePage, pageRows } = paginate(filtered, page, pageSize);
  useChangeEffect(() => { setPage(1); }, [search, statusFilter, modeFilter, pageSize]);

  const renderCompanyRow = useCallback((company) => {
    const companyId = normalizeId(company);
    const readiness = companyReadiness.get(companyId) || evaluateCompanySetup(company, 0);
    return (
      <>
        <td className={CELL}>
          <div className="flex items-center gap-1 truncate">
            {company?.locked && <FaLock size={9} className="shrink-0 text-red-600" title="Locked" />}
            <span className="truncate font-bold text-slate-900">{company.companyName}</span>
            {(company.companyCode || company.registrationNo) && (
              <span className="ml-1 shrink-0 font-normal text-slate-500">· {company.companyCode || company.registrationNo}</span>
            )}
          </div>
        </td>
        <td className={`${CELL} truncate text-slate-700`}>{getCompanyOperatingModeLabel(company?.companyMode)}</td>
        <td className={`${CELL} text-center`}><Status status={getCompanyStatusLabel(company)} /></td>
        <td className={CELL}>
          <div className="flex items-center gap-2 truncate">
            <ReadinessBar score={readiness.score} />
            {readiness.missing.length > 0 && (
              <span className="truncate text-[10px] text-slate-500" title={`Missing: ${readiness.missing.join(", ")}`}>
                {readiness.missing.slice(0, 2).join(", ")}{readiness.missing.length > 2 ? ` +${readiness.missing.length - 2}` : ""}
              </span>
            )}
          </div>
        </td>
        <td className={`${CELL} text-right tabular-nums`}>{companyUserCounts.get(companyId) || 0}</td>
        <td className={`${CELL} text-right tabular-nums`}>{readiness.enabledModules.length}</td>
        <td className={`${CELL} truncate text-slate-700`}>
          {company.email || "—"}
          <span className="ml-1.5 text-slate-500">· {[company.town, company.country].filter(Boolean).join(", ") || "—"}</span>
        </td>
        <td className={`${LAST_CELL} text-center whitespace-nowrap text-slate-600`}>{fmtDate(company.updatedAt || company.createdAt)}</td>
      </>
    );
  }, [companyReadiness, companyUserCounts]);

  const renderCompanyActions = useCallback((company) => (pendingId === normalizeId(company) ? (
    <div className="flex justify-end"><FaRedoAlt size={11} className="animate-spin text-slate-400" /></div>
  ) : (
    <div className="flex justify-end gap-1">
      <button type="button" onClick={() => onOpenCompanySetup(company)} className={ICON_BTN} title="Company Setup"><FaCog size={12} /></button>
      <button type="button" onClick={() => onOpenWorkspace(company)} className={ICON_BTN} title="Open workspace"><FaEye size={12} /></button>
      <button type="button" onClick={() => onEditCompany(company)} className={ICON_BTN} title="Edit company"><FaEdit size={12} /></button>
      <button type="button" onClick={() => onDeleteCompany(company)} className={DANGER_BTN} title="Delete company"><FaTrash size={12} /></button>
      <RowMenu items={[
        { label: "Operational Settings", icon: FaGlobeAfrica, onClick: () => onOpenOperationalSettings(company) },
        { label: "Manage Users", icon: FaUsers, onClick: () => onManageUsers(company) },
        { label: company?.locked ? "Unlock company" : "Lock company", icon: company?.locked ? FaLockOpen : FaLock, onClick: () => onToggleCompanyLock(company) },
        { label: "Reset Data", icon: FaEraser, onClick: () => onResetCompanyData(company), danger: true },
      ]} />
    </div>
  )), [pendingId, onOpenCompanySetup, onOpenWorkspace, onEditCompany, onDeleteCompany, onOpenOperationalSettings, onManageUsers, onToggleCompanyLock, onResetCompanyData]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar>
        <Chip>Companies: {filtered.length}</Chip>
        <Chip>Active: {activeCount}</Chip>
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-56" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search company, code, email, town…" />
        <AppSelect
          value={statusFilter === "all" ? "" : statusFilter}
          onChange={(v) => setStatusFilter(v || "all")}
          options={[
            { value: "Active", label: "Active" },
            { value: "Inactive", label: "Inactive" },
            { value: "Locked", label: "Locked" },
            { value: "Demo", label: "Demo" },
            { value: "attention", label: "Needs setup" },
          ]}
          placeholder="Status"
          clearable
          compact
        />
        <AppSelect
          value={modeFilter === "all" ? "" : modeFilter}
          onChange={(v) => setModeFilter(v || "all")}
          options={[
            { value: "property manager", label: "Property Manager" },
            { value: "self-managing landlord", label: "Self-Managing Landlord" },
            { value: "other", label: "Other" },
          ]}
          placeholder="Operating model"
          clearable
          compact
        />
        <ListToolbar.Divider />
        <RefreshButton onRefresh={onRefresh} busy={isFetching} />
        <ListToolbar.Divider />
        <ListToolbar.Button icon={FaPlus} onClick={onAddCompany}>Register Company</ListToolbar.Button>
      </ListToolbar>

      <MilikTable
        columns={[
          { label: "Company", width: "24%" },
          { label: "Operating Model", width: "13%" },
          { label: "Status", align: "center", width: "8%" },
          { label: "Readiness", width: "17%" },
          { label: "Users", align: "right", width: "5%" },
          { label: "Modules", align: "right", width: "6%" },
          { label: "Email · Location", width: "17%" },
          { label: "Updated", align: "center", width: "8%" },
        ]}
        rows={pageRows}
        loading={isFetching && companies.length === 0}
        empty="No companies match these filters."
        tableFixed
        actionsWidth="120px"
        rowClassName={(company) => (pendingId === normalizeId(company) ? "opacity-60" : "")}
        renderRow={renderCompanyRow}
        renderActions={renderCompanyActions}
      />

      <PaginationBar page={safePage} pages={pages} total={filtered.length} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} label="companies" />
    </div>
  );
};

// ─── Users ────────────────────────────────────────────────────────────────────
const UsersPanel = ({ companies, companyMap, selectedCompanyId, onSelectedCompanyIdChange, onRefresh, onAddUser, onEditUser, onToggleUserLock, onDeleteUser, onResetPassword, onViewAs }) => {
  const navigate = useNavigate();
  const [search, setSearch] = useTabState("/system-setup/users:search", "");
  const [statusFilter, setStatusFilter] = useTabState("/system-setup/users:statusFilter", "all");
  const [page, setPage] = useTabState("/system-setup/users:page", 1);
  const [pageSize, setPageSize] = useTabState("/system-setup/users:pageSize", DEFAULT_PAGE_SIZE);
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  const [refreshKey, setRefreshKey] = useState(0);
  // Bumped by any create/update/delete/lock-toggle anywhere in the app (even from the separate
  // Add/Edit User tab), so this panel's own server-paginated fetch stays correct without having to
  // hold the whole platform's users in memory the way a Redux-wide list would.
  const mutationVersion = useSelector(selectUserMutationVersion);

  const companyOptions = useMemo(() => companies.map((c) => ({ value: c._id, label: c.companyName })), [companies]);

  // The result remembers which request it answered, so "loading" is simply "the result on screen is
  // for a different request than the current filters" — no setState inside the effect.
  const requestKey = JSON.stringify([selectedCompanyId, statusFilter, debouncedSearch, page, pageSize, refreshKey, mutationVersion]);
  const [result, setResult] = useState({ key: null, data: { users: [], total: 0, totalPages: 1, lockedTotal: 0 } });
  const rows = result.data.users;
  const loading = result.key !== requestKey;

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);

  useChangeEffect(() => { setPage(1); }, [debouncedSearch, statusFilter, selectedCompanyId, pageSize]);

  useEffect(() => {
    let cancelled = false;
    adminRequests
      .get("/users", {
        params: {
          companyId: selectedCompanyId || undefined,
          search: debouncedSearch || undefined,
          status: statusFilter,
          page,
          limit: pageSize,
        },
      })
      .then((res) => {
        if (cancelled) return;
        const data = res?.data || {};
        setResult({ key: requestKey, data: { users: Array.isArray(data.users) ? data.users : [], total: data.total || 0, totalPages: data.totalPages || 1, lockedTotal: data.lockedTotal || 0 } });
      })
      .catch(() => {
        if (cancelled) return;
        setResult({ key: requestKey, data: { users: [], total: 0, totalPages: 1, lockedTotal: 0 } });
        toast.error("Failed to load users.");
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  const handleRefresh = () => {
    onRefresh();
    setRefreshKey((k) => k + 1);
  };

  const renderUserRow = useCallback((user) => (
    <>
      <td className={`${CELL} truncate font-semibold text-slate-900`}>{userName(user)}</td>
      <td className={`${CELL} truncate text-slate-700`}>
        {user?.email || "—"}
        {user?.phoneNumber && <span className="ml-1.5 text-slate-500">· {user.phoneNumber}</span>}
      </td>
      <td className={`${CELL} truncate text-slate-700`}>{getUserRoleLabel(user, companyMap)}</td>
      <td className={`${CELL} truncate text-slate-700`}>{getPrimaryCompanyName(user, companyMap)}</td>
      <td className={`${CELL} text-right tabular-nums`}>{getUserAssignedCompanyIds(user).length}</td>
      <td className={`${CELL} text-center`}><Status status={getUserStatusLabel(user)} /></td>
      <td className={`${LAST_CELL} text-center whitespace-nowrap text-slate-600`}>{fmtDate(user?.createdAt)}</td>
    </>
  ), [companyMap]);

  const renderUserActions = useCallback((user) => (
    <div className="flex justify-end gap-1">
      <button type="button" onClick={() => onEditUser(user)} className={ICON_BTN} title="Edit user & access"><FaEdit size={12} /></button>
      <button type="button" onClick={() => onToggleUserLock(user)} className={ICON_BTN} title={user?.locked ? "Unlock user" : "Lock user"}>
        {user?.locked ? <FaLockOpen size={12} /> : <FaLock size={12} />}
      </button>
      <button type="button" onClick={() => onResetPassword(user)} className={ICON_BTN} title="Reset password"><FaKey size={12} /></button>
      {!user?.superAdminAccess && !user?.isSystemAdmin && (
        <button type="button" onClick={() => onViewAs(user)} className={ICON_BTN} title="View as this user (read-only, 30 min)"><FaEye size={12} /></button>
      )}
      <button type="button" onClick={() => onDeleteUser(user)} className={DANGER_BTN} title="Delete user"><FaTrash size={12} /></button>
    </div>
  ), [onEditUser, onToggleUserLock, onResetPassword, onViewAs, onDeleteUser]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar>
        <Chip>Users: {result.data.total}</Chip>
        {result.data.lockedTotal > 0 && <Chip>Locked: {result.data.lockedTotal}</Chip>}
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-56" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, email, phone, role…" />
        <AppSelect value={selectedCompanyId} onChange={(v) => onSelectedCompanyIdChange(v ?? "")} options={companyOptions} placeholder="Company" clearable searchable compact />
        <AppSelect
          value={statusFilter === "all" ? "" : statusFilter}
          onChange={(v) => setStatusFilter(v || "all")}
          options={[{ value: "active", label: "Active" }, { value: "locked", label: "Locked" }, { value: "inactive", label: "Inactive" }]}
          placeholder="Status"
          clearable
          compact
        />
        <ListToolbar.Divider />
        <RefreshButton onRefresh={handleRefresh} busy={loading} />
        <ListToolbar.Button
          icon={FaShieldAlt}
          variant="outline"
          disabled={!selectedCompanyId}
          onClick={() => navigate(`/users/access-report?company=${selectedCompanyId}`)}
          title={selectedCompanyId ? "Who can do what in this company" : "Choose a company first"}
        >
          Access report
        </ListToolbar.Button>
        <ListToolbar.Divider />
        <ListToolbar.Button icon={FaUserPlus} onClick={onAddUser}>Add User</ListToolbar.Button>
      </ListToolbar>

      <MilikTable
        columns={[
          { label: "User", width: "20%" },
          { label: "Email · Phone", width: "24%" },
          { label: "Role", width: "13%" },
          { label: "Primary Company", width: "20%" },
          { label: "Companies", align: "right", width: "7%" },
          { label: "Status", align: "center", width: "8%" },
          { label: "Created", align: "center", width: "8%" },
        ]}
        rows={rows}
        loading={loading && rows.length === 0}
        empty="No users match these filters."
        tableFixed
        actionsWidth="130px"
        renderRow={renderUserRow}
        renderActions={renderUserActions}
      />

      <PaginationBar page={page} pages={result.data.totalPages} total={result.data.total} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} loading={loading} label="users" />
    </div>
  );
};

// ─── Setup: client companies that are inactive or not fully set up ─────────────
// (Free trials are a licence plan — see Licences. Milik's own billing company is left out.)
const SETUP_TOGGLES = [["payments", "Payments"], ["messaging", "Email/SMS"]];

const SetupPanel = ({ companies, companyReadiness, companyUserCounts, isFetching, onRefresh, onOpenWorkspace, onOpenCompanySetup }) => {
  const [savingId, setSavingId] = useState(null);
  const toggleNotNeeded = useCallback(async (company, key, label) => {
    const next = !company?.setupNotNeeded?.[key];
    setSavingId(normalizeId(company));
    try {
      await adminRequests.patch(`/companies/${normalizeId(company)}/setup-not-needed`, { [key]: next });
      toast.success(`${label} marked ${next ? "not needed" : "needed"} for ${company.companyName}`);
      await onRefresh();
    } catch (error) {
      toast.error(error?.response?.data?.message || `Could not update ${label}`);
    } finally {
      setSavingId(null);
    }
  }, [onRefresh]);

  const [page, setPage] = useTabState("/system-setup/setup:page", 1);
  const [pageSize, setPageSize] = useTabState("/system-setup/setup:pageSize", DEFAULT_PAGE_SIZE);

  const { rows, inactiveCount, attentionCount } = useMemo(() => {
    const clients = companies.filter((c) => !c?.isLicenceProvider);
    const inactive = clients.filter((c) => !isCompanyActive(c));
    const attention = clients.filter((c) => (companyReadiness.get(normalizeId(c))?.score || 0) < 80);
    const rows = [...new Map([...inactive, ...attention].map((c) => [normalizeId(c), c])).values()]
      .sort((a, b) => (companyReadiness.get(normalizeId(a))?.score || 0) - (companyReadiness.get(normalizeId(b))?.score || 0));
    return { rows, inactiveCount: inactive.length, attentionCount: attention.length };
  }, [companies, companyReadiness]);

  const { pages, safePage, pageRows } = paginate(rows, page, pageSize);

  const renderSetupRow = useCallback((company) => {
    const companyId = normalizeId(company);
    const readiness = companyReadiness.get(companyId) || evaluateCompanySetup(company, 0);
    return (
      <>
        <td className={`${CELL} truncate font-bold text-slate-900`}>{company.companyName}</td>
        <td className={`${CELL} text-center`}><Status status={!isCompanyActive(company) ? "Inactive" : "Pending"} /></td>
        <td className={`${CELL} truncate text-slate-700`}>{getCompanyOperatingModeLabel(company.companyMode)}</td>
        <td className={CELL}><ReadinessBar score={readiness.score} /></td>
        <td className={`${CELL} text-right tabular-nums`}>{companyUserCounts.get(companyId) || 0}</td>
        <td className={`${CELL} truncate text-slate-700`} title={[readiness.missing.join(", "), readiness.notNeeded?.length ? `Not needed: ${readiness.notNeeded.join(", ")}` : ""].filter(Boolean).join(" · ")}>
          {readiness.missing.length ? readiness.missing.join(", ") : "—"}
          {readiness.notNeeded?.length > 0 && <span className="ml-1.5 text-[10px] text-slate-400">(not needed: {readiness.notNeeded.join(", ")})</span>}
        </td>
        <td className={`${LAST_CELL} text-center whitespace-nowrap text-slate-600`}>{fmtDate(company.updatedAt || company.createdAt)}</td>
      </>
    );
  }, [companyReadiness, companyUserCounts]);

  const renderSetupActions = useCallback((company) => (
    <div className="flex justify-end gap-1">
      <button type="button" onClick={() => onOpenCompanySetup(company)} className={ICON_BTN} title="Company Setup"><FaCog size={12} /></button>
      <button type="button" onClick={() => onOpenWorkspace(company)} className={ICON_BTN} title="Open workspace"><FaEye size={12} /></button>
      {savingId === normalizeId(company) ? (
        <span className={ICON_BTN}><MilikLoader size="sm" /></span>
      ) : (
        <RowMenu items={SETUP_TOGGLES.map(([key, label]) => ({
          label: company?.setupNotNeeded?.[key] ? `${label}: needed` : `${label}: not needed`,
          onClick: () => toggleNotNeeded(company, key, label),
        }))} />
      )}
    </div>
  ), [onOpenCompanySetup, onOpenWorkspace, savingId, toggleNotNeeded]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar>
        <Chip>Inactive: {inactiveCount}</Chip>
        <Chip>Needs setup: {attentionCount}</Chip>
        <ListToolbar.Divider />
        <RefreshButton onRefresh={onRefresh} busy={isFetching} />
      </ListToolbar>

      <MilikTable
        columns={[
          { label: "Company", width: "24%" },
          { label: "Type", align: "center", width: "10%" },
          { label: "Operating Model", width: "14%" },
          { label: "Readiness", width: "11%" },
          { label: "Users", align: "right", width: "6%" },
          { label: "Missing Setup", width: "25%" },
          { label: "Updated", align: "center", width: "10%" },
        ]}
        rows={pageRows}
        loading={isFetching && companies.length === 0}
        empty="Every company is active and fully set up."
        tableFixed
        actionsWidth="70px"
        renderRow={renderSetupRow}
        renderActions={renderSetupActions}
      />

      <PaginationBar page={safePage} pages={pages} total={rows.length} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} label="companies" />
    </div>
  );
};

// ─── Audit log (the real, recorded log across every company) ─────────────────
const AUDIT_CATEGORIES = ["auth", "users", "company", "settings", "finance", "property", "propertySale", "carwash", "hr", "inventory", "clients", "legal", "system"];
const saveBlob = (blob, filename) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
};

// One access change from the audit log, in full: every right given or taken away, before → after.
const STATE_TONE = { allowed: "text-emerald-700", granted: "text-emerald-700", yes: "text-emerald-700", denied: "text-red-700", none: "text-red-700", no: "text-red-700" };
const AccessChangeDialog = ({ log, onClose }) => {
  const changes = log.metadata?.accessChanges || [];
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-950/45 px-4 backdrop-blur-[2px]" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="flex max-h-[80vh] w-full max-w-2xl flex-col border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 bg-[#0B3B2E] px-4 py-2.5 text-white">
          <h3 className="min-w-0 truncate text-sm font-black uppercase tracking-wide">Access changes — {log.targetName || "user"}</h3>
          <button type="button" onClick={onClose} className="text-white/70 hover:text-white"><FaTimes size={13} /></button>
        </div>
        <div className="border-b border-slate-200 px-4 py-2 text-[11px] text-slate-600">
          {fmtDateTime(log.createdAt)} · by <b className="text-slate-800">{log.actorName || "System"}</b>{log.actorEmail ? ` (${log.actorEmail})` : ""} · {changes.length} change{changes.length === 1 ? "" : "s"}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <table className="w-full table-fixed text-[11px]">
            <thead className="sticky top-0 bg-slate-100 text-left text-[10px] font-black uppercase tracking-wide text-slate-500">
              <tr><th className="w-[28%] px-3 py-1.5">Company</th><th className="px-3 py-1.5">Change</th><th className="w-[14%] px-3 py-1.5">Before</th><th className="w-[14%] px-3 py-1.5">After</th></tr>
            </thead>
            <tbody>
              {changes.map((c, i) => (
                <tr key={`${c.company}-${c.item}-${i}`} className="h-[26px] border-t border-slate-100">
                  <td className="truncate px-3 text-slate-600">{c.companyName || (c.company ? "—" : "All companies")}</td>
                  <td className="truncate px-3 font-semibold text-slate-800">{c.item}</td>
                  <td className={`truncate px-3 ${STATE_TONE[c.from] || "text-slate-600"}`}>{c.from}</td>
                  <td className={`truncate px-3 font-semibold ${STATE_TONE[c.to] || "text-slate-800"}`}>{c.to}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

const AuditPanel = ({ companies, companyMap }) => {
  const [search, setSearch] = useTabState("/system-setup/audit:search", "");
  const [companyId, setCompanyId] = useTabState("/system-setup/audit:companyId", "");
  const [category, setCategory] = useTabState("/system-setup/audit:category", "");
  const [severity, setSeverity] = useTabState("/system-setup/audit:severity", "");
  const [page, setPage] = useTabState("/system-setup/audit:page", 1);
  const [pageSize, setPageSize] = useTabState("/system-setup/audit:pageSize", DEFAULT_PAGE_SIZE);
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  const [refreshKey, setRefreshKey] = useState(0);
  // The fetch result remembers which request it answered, so "loading" is simply "the result on
  // screen is for a different request than the current filters" — no setState inside the effect.
  const requestKey = JSON.stringify([companyId, category, severity, debouncedSearch, page, pageSize, refreshKey]);
  const [result, setResult] = useState({ key: null, logs: [], total: 0, critical: 0, totalPages: 1 });
  const logs = result.logs;
  const loading = result.key !== requestKey;
  const [exporting, setExporting] = useState(false);
  const [openLog, setOpenLog] = useState(null);
  const filterParams = useMemo(() => ({
    companyId: companyId || "all",
    category: category || "all",
    severity: severity || "all",
    q: debouncedSearch || undefined,
  }), [companyId, category, severity, debouncedSearch]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    // paged by the server, so every recorded event is reachable and the total is exact
    adminRequests
      .get("/audit-logs", { params: { ...filterParams, page, limit: pageSize } })
      .then(({ data }) => {
        if (cancelled) return;
        setResult({ key: requestKey, logs: Array.isArray(data?.logs) ? data.logs : [], total: data?.total || 0, critical: data?.critical || 0, totalPages: data?.totalPages || 1 });
      })
      .catch((error) => {
        if (cancelled) return;
        setResult((prev) => ({ ...prev, key: requestKey }));
        toast.error(error?.response?.data?.message || "Failed to load the audit log");
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  useChangeEffect(() => { setPage(1); }, [companyId, category, severity, debouncedSearch, pageSize]);

  const exportCsv = async () => {
    setExporting(true);
    try {
      const { data } = await adminRequests.get("/audit-logs/export", { params: filterParams, responseType: "blob", timeout: 0 });
      saveBlob(data, `audit-log-${new Date().toISOString().slice(0, 10)}.csv`);
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to export the audit log");
    } finally {
      setExporting(false);
    }
  };

  const companyOptions = useMemo(() => companies.map((c) => ({ value: c._id, label: c.companyName })), [companies]);
  const rows = useMemo(() => logs.map((log, i) => ({ ...log, _key: log._id || `${log.action}-${log.createdAt}-${i}` })), [logs]);

  const renderAuditRow = useCallback((log) => (
    <>
      <td className={`${CELL} whitespace-nowrap text-slate-600 tabular-nums`}>{fmtDateTime(log.createdAt)}</td>
      <td className={`${CELL} truncate text-slate-700`}>{companyMap.get(normalizeId(log.company))?.companyName || "—"}</td>
      <td className={`${CELL} truncate`} title={log.actorEmail || ""}>
        <span className="font-semibold text-slate-900">{log.actorName || "System"}</span>
      </td>
      <td className={`${CELL} truncate`} title={log.message}>
        <span className="text-slate-900">{log.message}</span>
        {log.targetName && <span className="ml-1.5 text-slate-500">· {log.targetName}</span>}
        {log.metadata?.accessChanges?.length > 0 && <span className="ml-1.5 font-semibold text-[#F85A00]">· details</span>}
      </td>
      <td className={`${CELL} truncate text-slate-600`}>{log.category === "propertySale" ? "Property Sales" : log.category}</td>
      <td className={`${LAST_CELL} text-center`}><Status status={log.severity === "critical" ? "Critical" : log.severity === "important" ? "Important" : "Info"} /></td>
    </>
  ), [companyMap]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar>
        <Chip>Events: {result.total.toLocaleString()}</Chip>
        {result.critical > 0 && <Chip>Critical: {result.critical.toLocaleString()}</Chip>}
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-56" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search event, record, user…" />
        <AppSelect value={companyId} onChange={(v) => setCompanyId(v ?? "")} options={companyOptions} placeholder="All companies" clearable searchable compact />
        <AppSelect value={category} onChange={(v) => setCategory(v ?? "")} options={AUDIT_CATEGORIES.map((c) => ({ value: c, label: c === "propertySale" ? "Property Sales" : c.charAt(0).toUpperCase() + c.slice(1) }))} placeholder="Area" clearable compact />
        <AppSelect value={severity} onChange={(v) => setSeverity(v ?? "")} options={[{ value: "critical", label: "Critical" }, { value: "important", label: "Important" }, { value: "info", label: "Info" }]} placeholder="Severity" clearable compact />
        <ListToolbar.Divider />
        <RefreshButton onRefresh={() => setRefreshKey((k) => k + 1)} busy={loading} />
        <ListToolbar.Button icon={FaDownload} variant="outline" onClick={exportCsv} disabled={exporting} title="Export the filtered log as CSV (up to 5,000 events)">
          {exporting ? "Exporting…" : "Export"}
        </ListToolbar.Button>
      </ListToolbar>

      <MilikTable
        columns={[
          { label: "Date & Time", width: "12%" },
          { label: "Company", width: "16%" },
          { label: "User", width: "15%" },
          { label: "Event", width: "41%" },
          { label: "Area", width: "8%" },
          { label: "Severity", align: "center", width: "8%" },
        ]}
        rows={rows}
        rowKey="_key"
        loading={loading && logs.length === 0}
        empty="No recorded activity matches these filters."
        tableFixed
        renderRow={renderAuditRow}
        onRowClick={(log) => { if (log.metadata?.accessChanges?.length) setOpenLog(log); }}
      />

      <PaginationBar page={page} pages={result.totalPages} total={result.total} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} loading={loading} label="events" />
      {openLog && <AccessChangeDialog log={openLog} onClose={() => setOpenLog(null)} />}
    </div>
  );
};

// ─── Delete company (permanent, all data) ─────────────────────────────────────
// Milik admins only; the server also asks for the authenticator (the request interceptor shows the
// prompt and retries). Offers the full backup first, then the company name typed back.
const DeleteCompanyDialog = ({ company, onClose, onDeleted }) => {
  const companyId = normalizeId(company);
  const [confirmName, setConfirmName] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [backedUp, setBackedUp] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const nameMatches = confirmName.trim().toLowerCase() === String(company?.companyName || "").trim().toLowerCase();

  const downloadBackup = async () => {
    setDownloading(true);
    try {
      const url = `/companies/${companyId}/data-reset/backup`;
      // JSON preflight first: a blob error can't carry the authenticator prompt
      await adminRequests.get(url, { params: { scope: "all", preflight: 1 } });
      const { data } = await adminRequests.get(url, { params: { scope: "all" }, responseType: "blob", timeout: 0 });
      const safeName = String(company?.companyName || "company").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();
      saveBlob(data, `${safeName}-backup-${new Date().toISOString().slice(0, 10)}.json.gz`);
      setBackedUp(true);
      toast.success("Backup downloaded. Keep it safe before deleting.");
    } catch (error) {
      if (error?.response?.data?.code !== "STEP_UP_REQUIRED") toast.error(error?.response?.data?.message || "Backup download failed.");
    } finally {
      setDownloading(false);
    }
  };

  const remove = async () => {
    setDeleting(true);
    try {
      const { data } = await adminRequests.delete(`/companies/${companyId}`, { data: { confirmName: confirmName.trim() } });
      toast.success(data?.message || "Company deleted.");
      onDeleted(companyId);
    } catch (error) {
      if (error?.response?.data?.code !== "STEP_UP_REQUIRED") toast.error(error?.response?.data?.message || "Failed to delete company.");
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-950/45 px-4 backdrop-blur-[2px]">
      <div className="w-full max-w-lg border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 bg-red-800 px-4 py-2.5 text-white">
          <h3 className="flex min-w-0 items-center gap-2 text-sm font-black uppercase tracking-wide">
            <FaTrash size={12} /><span className="truncate">Delete company — {company?.companyName}</span>
          </h3>
          <button type="button" onClick={onClose} disabled={deleting} className="text-white/70 hover:text-white disabled:opacity-40"><FaTimes size={13} /></button>
        </div>
        <div className="space-y-3 bg-slate-50/60 p-4 text-xs">
          <div className="flex gap-2 border border-red-300 bg-red-50 p-3 text-red-900">
            <FaExclamationTriangle className="mt-0.5 shrink-0" />
            <span>
              This <b>permanently deletes ALL data</b> of this company — every module's records, accounts, settings, numbering and audit trail —
              and the users who belong only to it. Users who also belong to other companies keep their login. This cannot be undone;
              only the backup file below can restore anything. For a client who is leaving, lock the company instead.
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 border border-slate-200 bg-white p-3">
            <span className="font-bold text-slate-800">1. Download a full backup {backedUp && <span className="font-normal text-emerald-700">— done</span>}</span>
            <button type="button" onClick={downloadBackup} disabled={downloading || deleting} className="inline-flex h-8 items-center gap-1.5 border border-slate-300 bg-white px-3 font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
              {downloading ? <FaRedoAlt className="animate-spin" size={10} /> : <FaDownload size={10} />} {backedUp ? "Download again" : "Download backup"}
            </button>
          </div>
          <label className="flex flex-col border border-slate-200 bg-white p-3 font-bold text-slate-800">
            <span>2. Type <span className="font-black text-red-700">{company?.companyName}</span> to confirm</span>
            <input value={confirmName} onChange={(e) => setConfirmName(e.target.value)} disabled={deleting} autoFocus className="mt-1.5 h-7 border border-slate-300 px-2 text-xs font-normal outline-none focus:border-red-700" />
          </label>
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-white px-4 py-2.5">
          <button type="button" onClick={onClose} disabled={deleting} className="h-8 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Cancel</button>
          <button type="button" onClick={remove} disabled={!nameMatches || deleting} className="inline-flex h-8 items-center gap-1.5 bg-red-700 px-4 text-xs font-black text-white hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-50">
            {deleting ? <FaRedoAlt className="animate-spin" size={10} /> : <FaTrash size={10} />} Delete permanently
          </button>
        </div>
      </div>
    </div>
  );
};

// ─── Page root ────────────────────────────────────────────────────────────────
export default function SystemSetupPage() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();

  const companies = useSelector(selectAllCompanies);
  const companiesFetching = useSelector(selectCompanyIsFetching);
  // a user add/edit/delete anywhere bumps this, so the per-company counts reload
  const userMutationVersion = useSelector(selectUserMutationVersion);
  const currentUser = useSelector(selectCurrentUser);

  const rawSection = location.pathname.split("/")[2] || "overview";
  const activeSection = SECTION_ALIASES[rawSection] || rawSection;
  const companyFilterFromQuery = new URLSearchParams(location.search).get("company") || "";
  // Kept in tab state: the ?company= query is dropped when the tab bar navigates back (pathname
  // only), which used to clear the company filter while the users list's search/page stayed.
  const [selectedCompanyId, setSelectedCompanyId] = useTabState("/system-setup/users:companyId", companyFilterFromQuery);
  const viewAsReasonRef = useRef("");
  const [confirmDialog, setConfirmDialog] = useState({ isOpen: false, title: "", message: "", isDangerous: false, confirmText: "Confirm", onConfirm: null });
  const [pendingId, setPendingId] = useState(null);
  const [resetCompany, setResetCompany] = useState(null);
  const [deletingCompany, setDeletingCompany] = useState(null);

  const companyList = useMemo(() => (Array.isArray(companies) ? companies : []), [companies]);
  const companyMap = useMemo(() => new Map(companyList.map((c) => [normalizeId(c), c])), [companyList]);

  // users per company, counted by the server (GET /users/company-counts) instead of downloading every user
  const [userCounts, setUserCounts] = useState({ counts: new Map(), total: null });
  const companyUserCounts = userCounts.counts;

  const companyReadiness = useMemo(() => {
    const readiness = new Map();
    companyList.forEach((c) => readiness.set(normalizeId(c), evaluateCompanySetup(c, companyUserCounts.get(normalizeId(c)) || 0)));
    return readiness;
  }, [companyList, companyUserCounts]);

  useEffect(() => {
    if (!VALID_SECTIONS.includes(activeSection)) navigate("/system-setup/overview", { replace: true });
  }, [activeSection, navigate]);

  const isSystemAdmin = Boolean(currentUser?.isSystemAdmin || currentUser?.superAdminAccess);

  // High limits so a system admin always sees every record. Both fetches are skipped for non-admins
  // (the API enforces this too) so no partial data lands in Redux for them.
  const refreshCompanies = useCallback(() => dispatch(getCompanies({ includeDemo: true, limit: 500, view: "list" })), [dispatch]);
  const [usersFetching, setUsersFetching] = useState(false);
  const refreshUsers = useCallback(() => {
    setUsersFetching(true);
    return adminRequests.get("/users/company-counts")
      .then(({ data }) => setUserCounts({ counts: new Map(Object.entries(data?.counts || {})), total: data?.total ?? 0 }))
      .catch(() => {})
      .finally(() => setUsersFetching(false));
  }, []);
  useEffect(() => { if (isSystemAdmin) refreshCompanies(); }, [isSystemAdmin, refreshCompanies]);
  useEffect(() => { if (isSystemAdmin) refreshUsers(); }, [isSystemAdmin, refreshUsers, userMutationVersion]);
  useEffect(() => { if (companyFilterFromQuery) setSelectedCompanyId(companyFilterFromQuery); }, [companyFilterFromQuery, setSelectedCompanyId]);

  const handleRefresh = useCallback(() => {
    if (!isSystemAdmin) return;
    refreshCompanies();
    refreshUsers();
  }, [isSystemAdmin, refreshCompanies, refreshUsers]);

  const handleCompanyFilterChange = (companyId) => {
    setSelectedCompanyId(companyId);
    navigate(`/system-setup/users${companyId ? `?company=${companyId}` : ""}`, { replace: true });
  };

  const handleSwitchAndNavigate = async (company, route, successMessage) => {
    const companyId = normalizeId(company);
    if (!companyId) { toast.error("The selected company is missing a valid identifier."); return; }
    if (!(await confirmLeave(dirtyPaths()))) return;
    try {
      await dispatch(switchCompany(companyId));
      navigate(route, { state: { tabTitle: company?.companyName || "Company" } });
      if (successMessage) toast.success(successMessage);
    } catch (error) {
      toast.error(error?.response?.data?.message || error?.message || "Failed to switch company context.");
    }
  };

  const handleOpenCompanySetup = (company) => handleSwitchAndNavigate(company, "/company-setup", `Opened ${company?.companyName || "company"} in Company Setup`);
  const handleOpenOperationalSettings = (company) => handleSwitchAndNavigate(company, "/settings", `Opened ${company?.companyName || "company"} in Operational Settings`);
  const handleOpenWorkspace = (company) => handleSwitchAndNavigate(company, "/moduleDashboard", `Opened ${company?.companyName || "company"} workspace`);
  const handleManageUsers = (company) => {
    const id = normalizeId(company);
    if (!id) return;
    setSelectedCompanyId(id);
    navigate(`/system-setup/users?company=${id}`);
  };
  const handleEditCompany = (company) => {
    const id = normalizeId(company);
    if (!id) { toast.error("Unable to open this company record."); return; }
    navigate(`/add-company/${id}`, { state: { tabTitle: company?.companyName || "Company" } });
  };
  const handleAddCompany = () => navigate("/add-company", { state: { tabTitle: "New Company" } });
  const handleAddUser = () => navigate("/add-user", { state: { tabTitle: "New User" } });

  const closeConfirm = () => setConfirmDialog((prev) => ({ ...prev, isOpen: false }));

  const handleToggleCompanyLock = (company) => {
    const id = normalizeId(company);
    if (!id) return;
    const isLocked = Boolean(company?.locked);
    setConfirmDialog({
      isOpen: true,
      title: isLocked ? "Unlock company" : "Lock company",
      message: isLocked
        ? `Unlock ${company?.companyName || "this company"}? Users will be able to log in again.`
        : `Lock ${company?.companyName || "this company"}? All users of this company will be blocked from logging in.`,
      isDangerous: !isLocked,
      confirmText: isLocked ? "Unlock" : "Lock",
      onConfirm: async () => {
        closeConfirm();
        setPendingId(id);
        try {
          await dispatch(toggleCompanyLock(id));
          toast.success(isLocked ? "Company unlocked." : "Company locked.");
        } catch (error) {
          toast.error(error?.response?.data?.message || error?.message || "Failed to update company lock status.");
        } finally {
          setPendingId(null);
        }
      },
    });
  };

  const handleDeleteCompany = (company) => { if (normalizeId(company)) setDeletingCompany(company); };
  const handleCompanyDeleted = (id) => {
    setDeletingCompany(null);
    dispatch(deleteCompanySuccess(id));
    refreshUsers();
  };

  const handleEditUser = (user) => { const id = normalizeId(user); if (!id) return; navigate(`/add-user/${id}`, { state: { tabTitle: "User Access" } }); };

  const handleToggleUserLock = (user) => {
    const id = normalizeId(user);
    if (!id) return;
    const isLocked = Boolean(user?.locked);
    const name = userName(user);
    setConfirmDialog({
      isOpen: true,
      title: isLocked ? "Unlock user" : "Lock user",
      message: isLocked ? `Unlock ${name}? They will be able to sign in again.` : `Lock ${name}? They will be blocked from signing in immediately.`,
      isDangerous: !isLocked,
      confirmText: isLocked ? "Unlock" : "Lock",
      onConfirm: async () => {
        closeConfirm();
        try {
          await dispatch(toggleUserLock(id));
          toast.success(isLocked ? "User unlocked successfully." : "User locked successfully.");
        } catch (error) {
          toast.error(error?.response?.data?.message || error?.message || "Failed to update user lock status.");
        }
      },
    });
  };

  const handleDeleteUser = (user) => {
    const id = normalizeId(user);
    if (!id) return;
    setConfirmDialog({
      isOpen: true, title: "Delete user",
      message: `Delete ${userName(user)}? This action cannot be undone.`,
      isDangerous: true, confirmText: "Delete",
      onConfirm: async () => {
        try { await dispatch(deleteUser(id)); toast.success("User deleted successfully."); }
        catch (error) { toast.error(error?.response?.data?.message || error?.message || "Failed to delete user."); }
        finally { closeConfirm(); }
      },
    });
  };

  const handleResetPassword = (user) => {
    const id = normalizeId(user);
    if (!id) return;
    setConfirmDialog({
      isOpen: true, title: "Reset password",
      message: `Send a new temporary password to ${user?.email}?`,
      isDangerous: false, confirmText: "Reset & Send",
      onConfirm: async () => {
        try { await dispatch(resetUserPassword(id)); toast.success("New password sent to " + user.email); }
        catch (error) { toast.error(error?.response?.data?.message || error?.message || "Failed to reset password."); }
        finally { closeConfirm(); }
      },
    });
  };

  // Support: see Milik exactly as this user does (read-only, 30 minutes, audited in their company)
  const handleViewAs = (user) => {
    const id = normalizeId(user);
    if (!id) return;
    const name = `${user?.surname || ""} ${user?.otherNames || ""}`.trim() || user?.email;
    viewAsReasonRef.current = "";
    setConfirmDialog({
      isOpen: true, title: "View as user",
      message: (
        <>
          See Milik exactly as {name} does — their companies, modules and rights. It's read-only, ends after 30 minutes, and is recorded in their company's audit log. You'll be asked for your authenticator code.
          <input
            autoFocus
            maxLength={300}
            onChange={(e) => { viewAsReasonRef.current = e.target.value; }}
            placeholder="Reason (recorded in the audit log) — e.g. ticket #123, user can't see invoices"
            className="mt-3 block h-8 w-full border border-slate-300 px-2.5 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
          />
        </>
      ),
      isDangerous: false, confirmText: "View as User",
      onConfirm: async () => {
        closeConfirm();
        try {
          await startViewAsSession({
            userId: id,
            reason: viewAsReasonRef.current,
            returnPath: "/system-setup/users",
            signIn: (data) => dispatch(completeLogin(data)),
            flush: () => persistor.flush(),
          });
        } catch (error) {
          if (error?.response?.data?.code !== "STEP_UP_REQUIRED") {
            toast.error(error?.response?.data?.message || error?.message || "Could not start the view-as session.");
          }
        }
      },
    });
  };

  const busy = companiesFetching || usersFetching;

  return (
    <DashboardLayout lockContentScroll>
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-white">
        {!isSystemAdmin ? (
          <div className="p-3">
            <div className="flex items-center gap-2 border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <FaShieldAlt className="shrink-0 text-amber-600" />
              <span><span className="font-bold">Access restricted.</span> System Administration is for Milik Admin users only.</span>
            </div>
          </div>
        ) : (
          <>
            {activeSection === "overview" && (
              <OverviewPanel
                companies={companyList}
                userTotal={userCounts.total}
                companyReadiness={companyReadiness}
                companyUserCounts={companyUserCounts}
                onAddCompany={handleAddCompany}
                onAddUser={handleAddUser}
                onOpenWorkspace={handleOpenWorkspace}
                onRefresh={handleRefresh}
                busy={busy}
                navigate={navigate}
              />
            )}

            {activeSection === "companies" && (
              <CompaniesPanel
                companies={companyList}
                companyReadiness={companyReadiness}
                companyUserCounts={companyUserCounts}
                pendingId={pendingId}
                isFetching={companiesFetching}
                onRefresh={handleRefresh}
                onAddCompany={handleAddCompany}
                onEditCompany={handleEditCompany}
                onDeleteCompany={handleDeleteCompany}
                onResetCompanyData={setResetCompany}
                onToggleCompanyLock={handleToggleCompanyLock}
                onOpenCompanySetup={handleOpenCompanySetup}
                onOpenOperationalSettings={handleOpenOperationalSettings}
                onOpenWorkspace={handleOpenWorkspace}
                onManageUsers={handleManageUsers}
              />
            )}

            {activeSection === "users" && (
              <UsersPanel
                companies={companyList}
                companyMap={companyMap}
                selectedCompanyId={selectedCompanyId}
                onSelectedCompanyIdChange={handleCompanyFilterChange}
                onRefresh={handleRefresh}
                onAddUser={handleAddUser}
                onEditUser={handleEditUser}
                onToggleUserLock={handleToggleUserLock}
                onDeleteUser={handleDeleteUser}
                onResetPassword={handleResetPassword}
                onViewAs={handleViewAs}
              />
            )}

            {activeSection === "setup" && (
              <SetupPanel
                companies={companyList}
                companyReadiness={companyReadiness}
                companyUserCounts={companyUserCounts}
                isFetching={companiesFetching}
                onRefresh={handleRefresh}
                onOpenWorkspace={handleOpenWorkspace}
                onOpenCompanySetup={handleOpenCompanySetup}
              />
            )}

            {activeSection === "licences" && <LicencesPanel />}

            {activeSection === "security" && <SecurityPanel />}

            {activeSection === "health" && <HealthPanel />}

            {activeSection === "analytics" && <AnalyticsPanel />}

            {activeSection === "audit" && <AuditPanel companies={companyList} companyMap={companyMap} />}
          </>
        )}
      </div>

      {resetCompany && (
        <CompanyDataResetModal company={resetCompany} onClose={() => setResetCompany(null)} onFinished={refreshCompanies} />
      )}

      {deletingCompany && (
        <DeleteCompanyDialog company={deletingCompany} onClose={() => setDeletingCompany(null)} onDeleted={handleCompanyDeleted} />
      )}

      <MilikConfirmDialog
        isOpen={confirmDialog.isOpen}
        title={confirmDialog.title}
        message={confirmDialog.message}
        confirmText={confirmDialog.confirmText}
        cancelText="Cancel"
        isDangerous={confirmDialog.isDangerous}
        onConfirm={() => confirmDialog.onConfirm?.()}
        onCancel={closeConfirm}
      />
    </DashboardLayout>
  );
}

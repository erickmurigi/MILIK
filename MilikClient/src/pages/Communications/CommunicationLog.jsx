// SMS and Email logs share one page: same toolbar, table, row actions and compose panel, with the
// channel deciding the address field (phone / email), the endpoints and what can be resent.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSelector } from "react-redux";
import { toast } from "react-toastify";
import {
  FaDownload, FaExclamationTriangle, FaPaperPlane, FaPlus, FaRedo, FaSearch, FaSyncAlt,
  FaTimes, FaTimesCircle, FaTrash,
} from "react-icons/fa";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import PaginationBar from "../../components/PaginationBar";
import AppSelect from "../../components/common/AppSelect";
import StatusBadge from "../../components/common/StatusBadge";
import Spinner from "../../components/common/Spinner";
import { useConfirm } from "../../context/ConfirmContext";
import { useTabState } from "../../hooks/useTabState";
import { usePagedList } from "../../hooks/usePagedList";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import useDebounce from "../../hooks/useDebounce";
import { adminRequests } from "../../utils/requestMethods";
import { hasCompanyModule } from "../../utils/companyModules";
import { reportSendResult } from "../../utils/communicationSendResult";
import { MAX_RECIPIENTS_PER_SEND, RECIPIENT_LIMIT_MESSAGE } from "../../components/Communications/sendLimits";
import { countSmsInfo } from "../../utils/smsSegments";
import { fmtDateTime } from "../../utils/dates";
import { carWashApi } from "../../services/carWashApi";
import { saleApi } from "../../services/propertySaleApi";
import { inventoryApi } from "../../services/inventoryApi";

const DEFAULT_PAGE_SIZE = 50;

const CHANNELS = {
  sms: {
    noun: "SMS", plural: "messages", addressLabel: "Phone", addressKey: "phoneKey",
    logsPath: "/communications/sms-logs", exportPath: "/communications/sms-logs/export", extraParams: { channel: "sms" },
    searchPlaceholder: "Search name, phone, message…",
  },
  email: {
    noun: "Email", plural: "emails", addressLabel: "Email", addressKey: "emailKey",
    logsPath: "/communications/email-logs", exportPath: "/communications/email-logs/export", extraParams: {},
    searchPlaceholder: "Search name, email, subject…",
  },
};

const STATUS_TABS = [
  { key: "", label: "All", countKey: "all" },
  { key: "sent", label: "Sent", countKey: "sent" },
  { key: "failed", label: "Failed", countKey: "failed" },
  { key: "pending", label: "Pending", countKey: "pending" },
];

const STATUS_MAP = {
  sent: "border-emerald-200 bg-emerald-50 text-emerald-700",
  delivered: "border-emerald-200 bg-emerald-50 text-emerald-700",
  failed: "border-rose-200 bg-rose-50 text-rose-700",
  pending: "border-amber-200 bg-amber-50 text-amber-700",
};

// The send code logs these when it never tried (no number, duplicate recipient, blocked record) —
// the server refuses to resend them, so the button isn't offered.
const NOT_RESENDABLE = new Set(["Duplicate", "No address", "Blocked"]);

const TYPE_LABELS = {
  carwash_job_manual: "Car wash job", carwash_loyalty_manual: "Loyalty", carwash_loyalty_stamp: "Loyalty stamp",
  carwash_loyalty_reward: "Loyalty reward", carwash_payment: "Payment", carwash_job_ready: "Car ready",
  carwash_c2b_reply: "M-Pesa reply", carwash_payment_confirmed: "Payment confirmed", carwash_topup_confirmed: "Top-up confirmed",
  test_hashed_sms: "Test", adhoc: "Manual", adhoc_masked: "Manual", test_sms: "Manual", test_email: "Manual",
};
// "landlord_statement_ready_email" → "Landlord statement ready"
export const typeLabel = (key) => {
  if (!key) return "—";
  if (TYPE_LABELS[key]) return TYPE_LABELS[key];
  const words = String(key).replace(/_(sms|email)$/i, "").replace(/_/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "—";
};

const relativeTime = (value) => {
  const ms = Date.now() - new Date(value).getTime();
  if (!Number.isFinite(ms)) return "";
  const m = Math.floor(ms / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return d < 60 ? `${d} days ago` : "";
};

// ── contacts for the compose panel ────────────────────────────────────────────
const contactTypesFor = (channel, { hasPM, hasCarWash, hasHR, hasPropertySale, hasInventory }) => {
  const sms = channel === "sms";
  const t = (key, label, singular, contextType, phoneKey, emailKey, nameKey) => ({ key, label, singular, contextType, phoneKey, emailKey, nameKey });
  const types = [];
  if (hasPM) {
    types.push({ ...t("tenants", "Tenants", "Tenant", "tenant_bulk", "phone", "email", "name"), templateKey: `tenant_notice_${channel}` });
    types.push({ ...t("landlords", "Landlords", "Landlord", "landlord_bulk", "phoneNumber", "email", "landlordName"), templateKey: `landlord_notice_${channel}` });
  }
  // car wash customers have no email field
  if (hasCarWash && sms) types.push({ ...t("cw_customers", "Car Wash Customers", "Customer", "carwash_customer_bulk", "phone", "email", "name"), templateKey: "carwash_notice_sms" });
  if (hasHR) types.push({ ...t("employees", "Employees", "Employee", "hr_employee_bulk", "phoneNumber", "email", "_fullName"), templateKey: `hr_employee_notice_${channel}` });
  if (hasPropertySale) {
    types.push({ ...t("buyers", "Property Buyers", "Buyer", "sale_buyer_bulk", "phone", "email", "fullName"), templateKey: `sale_buyer_notice_${channel}` });
    types.push({ ...t("agents", "Sales Agents", "Agent", "sale_agent_bulk", "phone", "email", "fullName"), templateKey: `sale_agent_notice_${channel}` });
  }
  if (hasInventory) types.push({ ...t("suppliers", "Suppliers", "Supplier", "inv_supplier_bulk", "phone", "email", "name"), templateKey: `inv_supplier_notice_${channel}` });
  return types;
};

const listOf = (value, key) => (Array.isArray(value?.[key]) ? value[key] : Array.isArray(value) ? value : []);

// Server-side search, 100 per request.
const fetchContacts = async (key, businessId, search = "") => {
  const p = { limit: 100, ...(search ? { search } : {}) };
  switch (key) {
    case "tenants": return listOf((await adminRequests.get("/tenants", { params: { business: businessId, ...p } })).data, "tenants");
    case "landlords": return listOf((await adminRequests.get("/landlords", { params: { business: businessId, ...p } })).data, "landlords");
    case "cw_customers": return listOf(await carWashApi.listLoyaltyCustomers(p), "customers");
    case "employees":
      return listOf((await adminRequests.get("/hr/employees", { params: p })).data, "employees")
        .map((e) => ({ ...e, _fullName: [e.name, e.surname].filter(Boolean).join(" ") }));
    case "buyers": return listOf(await saleApi.listBuyers(p), "data");
    case "agents": return listOf(await saleApi.listAgents(p), "data");
    case "suppliers": return listOf(await inventoryApi.listSuppliers(p), "data");
    default: return [];
  }
};

const labelClass = "mb-1 block text-xs font-bold text-slate-900";
const inputClass = "h-7 w-full border border-slate-300 bg-white px-2.5 text-sm text-slate-900 placeholder:text-slate-500 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20";

// ── compose panel ─────────────────────────────────────────────────────────────
const ComposePanel = ({ channel, open, onClose, businessId, modules, onSent }) => {
  const cfg = CHANNELS[channel];
  const isSms = channel === "sms";
  const contactTypes = useMemo(() => contactTypesFor(channel, modules), [channel, modules]);

  const [selectedType, setSelectedType] = useState("manual");
  const [selectedIds, setSelectedIds] = useState([]);
  const [manualAddress, setManualAddress] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [contactSearch, setContactSearch] = useState("");
  const [contacts, setContacts] = useState([]);
  const [contactsLoading, setContactsLoading] = useState(false);
  const cache = useRef(new Map()); // per-type first page, fresh each time the panel opens

  useEffect(() => {
    if (!open) return;
    cache.current.clear();
    setSelectedType(contactTypes[0]?.key || "manual");
    setSelectedIds([]); setContactSearch(""); setContacts([]);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const debouncedContactSearch = useDebounce(contactSearch.trim(), 300);
  useEffect(() => {
    if (!open || selectedType === "manual" || !businessId) return undefined;
    const q = debouncedContactSearch;
    const cached = !q && cache.current.get(selectedType);
    if (cached) { setContacts(cached); return undefined; }
    let alive = true;
    setContactsLoading(true);
    fetchContacts(selectedType, businessId, q)
      .then((list) => { if (!alive) return; if (!q) cache.current.set(selectedType, list); setContacts(list); })
      .catch(() => { if (alive) setContacts([]); })
      .finally(() => { if (alive) setContactsLoading(false); });
    return () => { alive = false; };
  }, [open, selectedType, businessId, debouncedContactSearch]);

  const typeDef = contactTypes.find((t) => t.key === selectedType);
  const addressKey = typeDef?.[cfg.addressKey] || (isSms ? "phone" : "email");
  const nameKey = typeDef?.nameKey || "name";
  const singular = typeDef?.singular || "Contact";

  const visibleIds = contacts.map((c) => c._id);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));
  const toggleAll = () => setSelectedIds((prev) => (allVisibleSelected
    ? prev.filter((id) => !visibleIds.includes(id))
    : [...new Set([...prev, ...visibleIds])]));
  const toggle = (id) => setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const missingAddress = selectedIds.filter((id) => {
    const c = contacts.find((x) => x._id === id);
    return c && !String(c[addressKey] || "").trim();
  }).length;

  const smsInfo = useMemo(() => countSmsInfo(body), [body]);
  const recipients = selectedType === "manual" ? (manualAddress.trim() ? 1 : 0) : selectedIds.length - missingAddress;
  const overLimit = selectedType !== "manual" && selectedIds.length > MAX_RECIPIENTS_PER_SEND;

  const close = () => {
    setSelectedIds([]); setManualAddress(""); setSubject(""); setBody(""); setContactSearch(""); setSending(false);
    onClose();
  };

  const send = async () => {
    if (!isSms && !subject.trim()) { toast.error("Subject is required."); return; }
    if (!body.trim()) { toast.error("Message is required."); return; }
    if (selectedType === "manual" && !manualAddress.trim()) { toast.error(`Enter ${isSms ? "a phone number" : "an email address"}.`); return; }
    if (selectedType !== "manual" && !selectedIds.length) { toast.error(`Select at least one ${singular.toLowerCase()}.`); return; }
    if (overLimit) { toast.error(RECIPIENT_LIMIT_MESSAGE); return; }
    setSending(true);
    try {
      const { data } = selectedType === "manual"
        ? await adminRequests.post("/communications/send-manual", {
          business: businessId, channel, to: manualAddress.trim(), body: body.trim(), ...(isSms ? {} : { subject: subject.trim() }),
        })
        : await adminRequests.post("/communications/send", {
          business: businessId, contextType: typeDef.contextType, channel, templateKey: typeDef.templateKey,
          recordIds: selectedIds, customBody: body.trim(), ...(isSms ? {} : { customSubject: subject.trim() }),
        });
      const done = reportSendResult(data, isSms ? "SMS" : "email");
      onSent();
      if (done) close();
    } catch (err) {
      toast.error(err?.response?.data?.message || `Failed to send ${cfg.noun.toLowerCase()}.`);
    } finally {
      setSending(false);
    }
  };

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[80] flex">
      <div className="absolute inset-0 bg-black/40" onClick={close} />
      <div className="absolute inset-y-0 right-0 flex w-full max-w-[520px] flex-col bg-white shadow-2xl">
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-2">
          <h3 className="text-[11px] font-black uppercase tracking-wide text-slate-800">New {cfg.noun}</h3>
          <button type="button" onClick={close} className="p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900" title="Close"><FaTimes size={12} /></button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-3">
          <AppSelect
            label="Send to"
            value={selectedType}
            onChange={(v) => { setSelectedType(v ?? "manual"); setSelectedIds([]); setContactSearch(""); }}
            options={[...contactTypes.map((t) => ({ value: t.key, label: t.label })), { value: "manual", label: isSms ? "A phone number" : "An email address" }]}
            size="sm"
          />

          {selectedType === "manual" ? (
            <div>
              <label className={labelClass}>{cfg.addressLabel}</label>
              <input
                type={isSms ? "tel" : "email"}
                value={manualAddress}
                onChange={(e) => setManualAddress(e.target.value)}
                placeholder={isSms ? "07XX XXX XXX" : "name@example.com"}
                className={inputClass}
              />
            </div>
          ) : (
            <div className="border border-slate-200">
              <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-2 py-1">
                <input type="checkbox" checked={allVisibleSelected} onChange={toggleAll} disabled={!contacts.length || contactsLoading} className="h-3.5 w-3.5 accent-[#0B3B2E]" title="Select all shown" />
                <div className="relative flex-1">
                  <FaSearch size={9} className="pointer-events-none absolute left-1.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    value={contactSearch}
                    onChange={(e) => setContactSearch(e.target.value)}
                    placeholder={`Search ${singular.toLowerCase()}s…`}
                    className="h-6 w-full border border-slate-200 bg-white pl-5 pr-2 text-[11px] outline-none focus:border-[#0B3B2E]"
                  />
                </div>
                {contactsLoading && <Spinner size="sm" />}
                <span className="shrink-0 text-[10px] font-bold text-slate-600">{selectedIds.length} selected</span>
                {selectedIds.length > 0 && <button type="button" onClick={() => setSelectedIds([])} className="text-[10px] font-bold text-slate-500 hover:text-slate-900">Clear</button>}
              </div>
              <div className="max-h-[220px] overflow-y-auto">
                {!contactsLoading && !contacts.length ? (
                  <p className="py-5 text-center text-[11px] text-slate-400">{contactSearch ? `No ${singular.toLowerCase()}s match "${contactSearch}"` : `No ${singular.toLowerCase()}s found`}</p>
                ) : contacts.map((c) => {
                  const address = String(c[addressKey] || "").trim();
                  const checked = selectedIds.includes(c._id);
                  return (
                    <label key={c._id} className={`flex cursor-pointer items-center gap-2 border-b border-gray-100 px-2 py-1 text-[11px] last:border-b-0 ${checked ? "bg-[#EBF5EF]" : "hover:bg-slate-50"}`}>
                      <input type="checkbox" checked={checked} onChange={() => toggle(c._id)} className="h-3.5 w-3.5 accent-[#0B3B2E]" />
                      <span className="truncate font-semibold text-slate-800">{String(c[nameKey] || singular)}</span>
                      {address
                        ? <span className="ml-auto shrink-0 truncate text-slate-500">{address}</span>
                        : <span className="ml-auto shrink-0 text-[10px] font-semibold text-amber-700">No {cfg.addressLabel.toLowerCase()}</span>}
                    </label>
                  );
                })}
              </div>
              {missingAddress > 0 && (
                <p className="border-t border-amber-100 bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-800">
                  {missingAddress} selected {missingAddress === 1 ? "has" : "have"} no {cfg.addressLabel.toLowerCase()} and will be skipped.
                </p>
              )}
            </div>
          )}

          {!isSms && (
            <div>
              <label className={labelClass}>Subject</label>
              <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Email subject" className={inputClass} />
            </div>
          )}

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs font-bold text-slate-900">Message</label>
              {isSms && (
                <span className={`text-[10px] font-bold tabular-nums ${smsInfo.segments > 1 ? "text-amber-700" : "text-slate-500"}`}>
                  {smsInfo.chars} chars · {smsInfo.segments || 1} part{smsInfo.segments > 1 ? "s" : ""} · {smsInfo.remaining} left{smsInfo.encoding === "Unicode" ? " · Unicode" : ""}
                </span>
              )}
            </div>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={isSms ? 5 : 9}
              placeholder={isSms ? "Type your SMS…" : "Type your email…"}
              className="w-full resize-none border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 outline-none transition placeholder:text-slate-500 focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
            />
            {isSms && smsInfo.encoding === "Unicode" && (
              <p className="mt-1 text-[10px] text-slate-500">Emoji or special characters make each part hold 70 characters instead of 160.</p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-slate-200 bg-white px-3 py-2">
          <span className={`text-[11px] ${overLimit ? "font-semibold text-rose-700" : "text-slate-600"}`}>
            {overLimit ? RECIPIENT_LIMIT_MESSAGE : recipients > 0
              ? <>{recipients.toLocaleString()} recipient{recipients === 1 ? "" : "s"}{isSms && smsInfo.segments > 0 ? ` · ${(recipients * smsInfo.segments).toLocaleString()} SMS` : ""}</>
              : "No recipients yet"}
          </span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={close} className="h-8 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
            <button
              type="button"
              onClick={send}
              disabled={sending || !body.trim() || (!isSms && !subject.trim()) || recipients === 0 || overLimit}
              className="inline-flex h-8 items-center gap-1.5 bg-[#0B3B2E] px-4 text-xs font-black text-white transition hover:bg-[#0A3127] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {sending ? <Spinner size="sm" /> : <FaPaperPlane size={11} />}
              {sending ? "Sending…" : `Send ${cfg.noun}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

// ── page ──────────────────────────────────────────────────────────────────────
const CELL = "px-3 py-1.5 border-r border-gray-100 normal-case";
const LAST_CELL = "px-3 py-1.5 normal-case";
const ACTION_BTN = "p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40";
const DELETE_BTN = "p-1 text-red-600 hover:bg-red-50 hover:text-red-800 disabled:opacity-40";

const Fact = ({ label, children }) => (
  <div className="flex gap-2 py-0.5 text-[11px]">
    <span className="w-24 shrink-0 text-slate-500">{label}</span>
    <span className="min-w-0 break-words font-semibold text-slate-800">{children || "—"}</span>
  </div>
);

export default function CommunicationLog({ channel }) {
  const cfg = CHANNELS[channel];
  const isSms = channel === "sms";
  const confirm = useConfirm();
  const { currentUser } = useSelector((s) => s.auth || {});
  const { currentCompany } = useSelector((s) => s.company || {});
  const businessId = currentCompany?._id || (typeof currentUser?.company === "string" ? currentUser.company : currentUser?.company?._id) || "";

  const modules = useMemo(() => ({
    hasPM: hasCompanyModule(currentCompany, "propertyManagement"),
    hasCarWash: hasCompanyModule(currentCompany, "carwash"),
    hasHR: hasCompanyModule(currentCompany, "hr"),
    hasPropertySale: hasCompanyModule(currentCompany, "propertySale"),
    hasInventory: hasCompanyModule(currentCompany, "inventory"),
  }), [currentCompany]);

  const ns = `/communications/${channel}`;
  const [status, setStatus] = useTabState(`${ns}:status`, "");
  const [search, setSearch] = useTabState(`${ns}:search`, "");
  const [templateKey, setTemplateKey] = useTabState(`${ns}:type`, "");
  const [from, setFrom] = useTabState(`${ns}:from`, "");
  const [to, setTo] = useTabState(`${ns}:to`, "");
  const [page, setPage] = useTabState(`${ns}:page`, 1);
  const [pageSize, setPageSize] = useTabState(`${ns}:pageSize`, DEFAULT_PAGE_SIZE);
  const [compose, setCompose] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [exporting, setExporting] = useState(false);

  const debouncedSearch = useDebounce(search.trim(), 400);
  useChangeEffect(() => { setPage(1); }, [status, debouncedSearch, templateKey, from, to, setPage]);

  const params = useMemo(() => ({
    business: businessId, status, search: debouncedSearch, templateKey, from, to, page, limit: pageSize,
  }), [businessId, status, debouncedSearch, templateKey, from, to, page, pageSize]);

  const queryFor = useCallback((p) => {
    const q = { ...cfg.extraParams, business: p.business };
    ["status", "search", "templateKey", "from", "to"].forEach((k) => { if (p[k]) q[k] = p[k]; });
    return q;
  }, [cfg.extraParams]);

  const fetchPage = useCallback((p, { signal } = {}) => adminRequests
    .get(cfg.logsPath, { params: { ...queryFor(p), page: p.page, limit: p.limit }, signal })
    .then(({ data }) => ({
      data: Array.isArray(data?.logs) ? data.logs : [],
      total: data?.pagination?.total || 0,
      pages: data?.pagination?.pages || 1,
      meta: { counts: data?.counts || {}, types: Array.isArray(data?.types) ? data.types : [] },
    })), [cfg.logsPath, queryFor]);

  const onError = useCallback(() => toast.error(`Failed to load the ${cfg.noun.toLowerCase()} log`), [cfg.noun]);
  const { rows, total, pages, meta, loading, blank, reload, prefetchPage } = usePagedList(`${ns}:log`, params, fetchPage, { onError });
  const counts = meta?.counts || {};

  const typeOptions = useMemo(() => {
    const list = (meta?.types || []).map((t) => ({ value: t.key, label: `${typeLabel(t.key)} (${t.count.toLocaleString()})` }));
    // keep the chosen type listed even when the current filters return none of it
    if (templateKey && !list.some((o) => o.value === templateKey)) list.unshift({ value: templateKey, label: typeLabel(templateKey) });
    return list;
  }, [meta, templateKey]);

  const successRate = counts.sent + counts.failed > 0 ? Math.round((counts.sent / (counts.sent + counts.failed)) * 100) : null;
  const filtersOn = Boolean(search || templateKey || from || to);
  const resetFilters = () => { setSearch(""); setTemplateKey(""); setFrom(""); setTo(""); };

  const handleResend = useCallback(async (log) => {
    setBusyId(log._id);
    try {
      await adminRequests.post(`/communications/sms-logs/${log._id}/resend`);
      toast.success(`SMS resent to ${log.recipientName || log.to}.`);
      reload();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to resend SMS.");
    } finally {
      setBusyId(null);
    }
  }, [reload]);

  const handleDelete = useCallback(async (log) => {
    if (!(await confirm({ title: "Delete log entry", message: `Delete this ${cfg.noun.toLowerCase()} log entry? This cannot be undone.`, confirmText: "Delete", isDangerous: true }))) return;
    setBusyId(log._id);
    try {
      await adminRequests.delete(`/communications/sms-logs/${log._id}`);
      toast.success("Log entry deleted.");
      reload();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to delete log entry.");
    } finally {
      setBusyId(null);
    }
  }, [confirm, cfg.noun, reload]);

  const handleExport = async () => {
    setExporting(true);
    try {
      const res = await adminRequests.get(cfg.exportPath, { params: queryFor(params), responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${channel}-log-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      if (res.headers?.["x-export-truncated"] === "1") toast.info("Exported the newest 5,000 — narrow the dates for the rest.");
    } catch {
      toast.error("Export failed.");
    } finally {
      setExporting(false);
    }
  };

  const canResend = (log) => isSms && log.status === "failed" && !log.blocked && !NOT_RESENDABLE.has(log.error);
  const canDelete = (log) => log.status !== "sent" || log.isTest;

  const renderRow = useCallback((log) => {
    const when = log.sentAt || log.createdAt;
    const address = log.to?.startsWith("masked:") ? "M-Pesa number (hidden)" : (log.to || "—");
    return (
      <>
        <td className={`${CELL} truncate`} title={`${log.recipientName || ""} ${address}`.trim()}>
          <span className="font-semibold text-slate-900">{log.recipientName || "—"}</span>
          <span className="ml-1.5 text-slate-500">· {address}</span>
        </td>
        <td className={`${CELL} truncate text-slate-700`} title={isSms ? log.body : log.subject}>
          {isSms ? (log.body || "—") : (
            <>
              <span className="font-semibold text-slate-800">{log.subject || "—"}</span>
              {log.body && <span className="ml-1.5 text-slate-500">· {String(log.body).replace(/\s+/g, " ").slice(0, 120)}</span>}
            </>
          )}
        </td>
        <td className={`${CELL} truncate text-slate-700`}>{typeLabel(log.templateKey)}</td>
        <td className={`${CELL} truncate`} title={log.error || ""}>
          <StatusBadge status={log.status} map={STATUS_MAP} />
          {log.status === "failed" && log.error && <span className="ml-1.5 text-[10px] text-rose-600">{log.error}</span>}
        </td>
        <td className={`${LAST_CELL} whitespace-nowrap text-right tabular-nums text-slate-700`} title={relativeTime(when)}>{fmtDateTime(when)}</td>
      </>
    );
  }, [isSms]);

  const renderActions = useCallback((log) => (
    <div className="flex justify-end gap-0.5">
      {canResend(log) && (
        <button type="button" onClick={() => handleResend(log)} disabled={busyId === log._id} className={ACTION_BTN} title="Resend">
          {busyId === log._id ? <Spinner size="sm" /> : <FaRedo size={12} />}
        </button>
      )}
      {canDelete(log) && (
        <button type="button" onClick={() => handleDelete(log)} disabled={busyId === log._id} className={DELETE_BTN} title="Delete log entry">
          <FaTrash size={12} />
        </button>
      )}
    </div>
  ), [busyId, handleResend, handleDelete]); // eslint-disable-line react-hooks/exhaustive-deps

  const renderExpanded = useCallback((log) => (
    <div className="grid gap-3 border border-slate-200 bg-white p-2.5 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <div>
        <Fact label="Recipient">{log.recipientName}</Fact>
        <Fact label={cfg.addressLabel}>{log.to?.startsWith("masked:") ? "M-Pesa number (hidden)" : log.to}</Fact>
        <Fact label="Type">{typeLabel(log.templateKey)}</Fact>
        <Fact label="Sent by">{[log.profileName, log.provider].filter(Boolean).join(" · ")}</Fact>
        {isSms && <Fact label="Cost">{log.costLabel}</Fact>}
        <Fact label="Message ID"><span className="font-mono text-[10px]">{log.providerMessageId}</span></Fact>
        <Fact label="Time">{fmtDateTime(log.sentAt || log.createdAt)}</Fact>
        {log.isTest ? <Fact label="Note">Test message</Fact>
          : log.templateKey === "manual" && <Fact label="Note">Sent by hand from this page</Fact>}
      </div>
      <div className="min-w-0">
        {!isSms && <p className="mb-1 text-[11px] font-bold text-slate-900">{log.subject || "No subject"}</p>}
        <div className="max-h-56 overflow-y-auto whitespace-pre-wrap border border-slate-200 bg-slate-50 px-2.5 py-2 text-[11px] leading-relaxed text-slate-800">
          {log.body || "—"}
        </div>
        {log.error && (
          <p className="mt-1.5 flex items-start gap-1.5 border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] text-rose-700">
            <FaExclamationTriangle size={10} className="mt-0.5 shrink-0" /> {log.error}
          </p>
        )}
      </div>
    </div>
  ), [cfg.addressLabel, isSms]);

  return (
    <DashboardLayout lockContentScroll>
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-white">
        <ListToolbar>
          {STATUS_TABS.map((tab) => (
            <ListToolbar.Button key={tab.key || "all"} variant={status === tab.key ? "primary" : "outline"} onClick={() => setStatus(tab.key)}>
              {tab.label}
              <span className="ml-0.5 tabular-nums opacity-80">{(counts[tab.countKey] ?? 0).toLocaleString()}</span>
            </ListToolbar.Button>
          ))}
          {successRate !== null && (
            <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700" title="Sent out of sent + failed, for the current filters">
              Success {successRate}%
            </span>
          )}
          <ListToolbar.Divider />
          <div className="relative shrink-0">
            <FaSearch size={8} className="pointer-events-none absolute left-1.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <ListToolbar.Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={cfg.searchPlaceholder} width="w-56" className="pl-5 pr-5" />
            {search && (
              <button type="button" onClick={() => setSearch("")} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600" title="Clear search">
                <FaTimesCircle size={9} />
              </button>
            )}
          </div>
          <AppSelect value={templateKey} onChange={(v) => setTemplateKey(v ?? "")} options={typeOptions} placeholder="All types" clearable searchable compact />
          <span className="shrink-0 text-[10px] font-semibold text-slate-500">From</span>
          <ListToolbar.Input width="w-[5.5rem]" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
          <span className="shrink-0 text-[10px] font-semibold text-slate-500">To</span>
          <ListToolbar.Input width="w-[5.5rem]" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
          {filtersOn && <ListToolbar.Button variant="outline" icon={FaTimes} onClick={resetFilters}>Reset</ListToolbar.Button>}
          <ListToolbar.Divider />
          <ListToolbar.Button variant="outline" icon={FaSyncAlt} onClick={reload} disabled={loading}>Refresh</ListToolbar.Button>
          <ListToolbar.Button variant="outline" icon={FaDownload} onClick={handleExport} disabled={exporting || !total}>{exporting ? "Exporting…" : "Export"}</ListToolbar.Button>
          <ListToolbar.Button icon={FaPlus} onClick={() => setCompose(true)} className="ml-auto">New {cfg.noun}</ListToolbar.Button>
        </ListToolbar>

        <MilikTable
          columns={isSms ? [
            { label: "Recipient", width: "24%" },
            { label: "Message", width: "38%" },
            { label: "Type", width: "12%" },
            { label: "Status", width: "12%" },
            { label: "Sent", width: "14%", align: "right" },
          ] : [
            { label: "Recipient", width: "24%" },
            { label: "Subject", width: "38%" },
            { label: "Type", width: "12%" },
            { label: "Status", width: "12%" },
            { label: "Sent", width: "14%", align: "right" },
          ]}
          rows={rows}
          rowKey="_id"
          loading={blank}
          empty={filtersOn ? `No ${cfg.plural} match these filters.` : `No ${cfg.plural} yet.`}
          minWidth="900px"
          renderRow={renderRow}
          renderActions={renderActions}
          renderExpanded={renderExpanded}
        />

        <PaginationBar
          page={page}
          pages={pages}
          total={total}
          pageSize={pageSize}
          onPageChange={setPage}
          onPrefetch={prefetchPage}
          onPageSizeChange={(n) => { setPageSize(n); setPage(1); }}
          loading={loading}
          label={cfg.plural}
        />
      </div>

      <ComposePanel channel={channel} open={compose} onClose={() => setCompose(false)} businessId={businessId} modules={modules} onSent={reload} />
    </DashboardLayout>
  );
}

import React, { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { useTabState } from "../../hooks/useTabState";
import { useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import {
  FaEnvelope, FaSearch, FaSyncAlt, FaPaperPlane,
  FaTimesCircle, FaPlus, FaTimes, FaCheckCircle,
  FaChevronDown, FaChevronRight, FaExclamationTriangle, FaInbox,
  FaTrash, FaAt, FaSms,
} from "react-icons/fa";
import StatusBadge from "../../components/common/StatusBadge";
import Spinner from "../../components/common/Spinner";
import { toast } from "react-toastify";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import { adminRequests } from "../../utils/requestMethods";
import { hasCompanyModule } from "../../utils/companyModules";
import { saleApi } from "../../services/propertySaleApi";
import { inventoryApi } from "../../services/inventoryApi";
import AppSelect from "../../components/common/AppSelect";
import PaginationBar from "../../components/PaginationBar";
import MilikTable from "../../components/common/MilikTable";
import ListToolbar from "../../components/common/ListToolbar";
import { useConfirm } from "../../context/ConfirmContext";
import { fmtDateTime } from "../../utils/dates";

const DEFAULT_PAGE_SIZE = 50;

const TABS = [
  { key: "",        label: "ALL",     countKey: "all" },
  { key: "sent",    label: "SENT",    countKey: "sent" },
  { key: "failed",  label: "FAILED",  countKey: "failed" },
  { key: "pending", label: "PENDING", countKey: "pending" },
];

const STATUS_MAP = {
  sent:      "border-emerald-300 bg-emerald-50 text-emerald-700",
  delivered: "border-teal-300 bg-teal-50 text-teal-700",
  opened:    "border-sky-300 bg-sky-50 text-sky-700",
  failed:    "border-rose-300 bg-rose-50 text-rose-700",
  error:     "border-rose-300 bg-rose-50 text-rose-700",
  pending:   "border-amber-300 bg-amber-50 text-amber-700",
  bounced:   "border-orange-300 bg-orange-50 text-orange-700",
};

const fmtRel = (v) => {
  if (!v) return "";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "";
  const diff = Date.now() - d.getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
};


// Registry of all selectable contact types — built per-company based on enabled modules.
// Car Wash Customers are deliberately excluded: CarWashCustomer has no email field to send to.
const buildContactTypes = ({ hasPM, hasHR, hasPropertySale, hasInventory }) => {
  const types = [];
  if (hasPM) {
    types.push({ key: "tenants",   label: "Tenants",        singular: "Tenant",   contextType: "tenant_bulk",     templateKey: "tenant_notice_email",     emailKey: "email", nameKey: "name" });
    types.push({ key: "landlords", label: "Landlords",      singular: "Landlord", contextType: "landlord_bulk",   templateKey: "landlord_notice_email",   emailKey: "email", nameKey: "landlordName" });
  }
  if (hasHR) types.push({ key: "employees", label: "Employees", singular: "Employee", contextType: "hr_employee_bulk", templateKey: "hr_employee_notice_email", emailKey: "email", nameKey: "_fullName" });
  if (hasPropertySale) {
    types.push({ key: "buyers", label: "Property Buyers", singular: "Buyer", contextType: "sale_buyer_bulk", templateKey: "sale_buyer_notice_email", emailKey: "email", nameKey: "fullName" });
    types.push({ key: "agents", label: "Sales Agents",    singular: "Agent", contextType: "sale_agent_bulk", templateKey: "sale_agent_notice_email", emailKey: "email", nameKey: "fullName" });
  }
  if (hasInventory) types.push({ key: "suppliers", label: "Suppliers", singular: "Supplier", contextType: "inv_supplier_bulk", templateKey: "inv_supplier_notice_email", emailKey: "email", nameKey: "name" });
  return types;
};

// Server-side search for each contact type (100 results per request)
const fetchContacts = async (key, businessId, search = "") => {
  const p = { limit: 100, ...(search ? { search } : {}) };
  switch (key) {
    case "tenants": {
      const res = await adminRequests.get("/tenants", { params: { business: businessId, ...p } });
      return Array.isArray(res?.data?.tenants) ? res.data.tenants : Array.isArray(res?.data) ? res.data : [];
    }
    case "landlords": {
      const res = await adminRequests.get("/landlords", { params: { business: businessId, ...p } });
      return Array.isArray(res?.data?.landlords) ? res.data.landlords : Array.isArray(res?.data) ? res.data : [];
    }
    case "employees": {
      const res = await adminRequests.get("/hr/employees", { params: p });
      const list = Array.isArray(res?.data?.employees) ? res.data.employees : Array.isArray(res?.data) ? res.data : [];
      return list.map(e => ({ ...e, _fullName: [e.name, e.surname].filter(Boolean).join(" ") }));
    }
    case "buyers": {
      const res = await saleApi.listBuyers(p);
      return Array.isArray(res?.data) ? res.data : [];
    }
    case "agents": {
      const res = await saleApi.listAgents(p);
      return Array.isArray(res?.data) ? res.data : [];
    }
    case "suppliers": {
      const res = await inventoryApi.listSuppliers(p);
      return Array.isArray(res) ? res : [];
    }
    default: return [];
  }
};

// ── Compose slide panel ────────────────────────────────────────────────────────
const ComposePanel = ({ open, onClose, businessId, hasPM, hasHR, hasPropertySale, hasInventory, onSent }) => {
  const contactTypes = useMemo(
    () => buildContactTypes({ hasPM, hasHR, hasPropertySale, hasInventory }),
    [hasPM, hasHR, hasPropertySale, hasInventory]
  );

  const [selectedType,    setSelectedType]    = useTabState("/communications/email:selectedType", "manual");
  const [selectedIds,     setSelectedIds]     = useState([]);
  const [manualEmail,     setManualEmail]     = useState("");
  const [subject,         setSubject]         = useState("");
  const [body,            setBody]            = useState("");
  const [sending,         setSending]         = useState(false);
  const [contactSearch,   setContactSearch]   = useState("");
  const [contacts,        setContacts]        = useState([]);
  const [contactsLoading, setContactsLoading] = useState(false);

  // Session-level cache: avoids re-fetching the same contact list if user switches type and back
  const cache = React.useRef(new Map());

  // Reset on panel open; clear cache so data is fresh each time panel opens
  useEffect(() => {
    if (open) {
      cache.current.clear();
      const first = contactTypes.length > 0 ? contactTypes[0].key : "manual";
      setSelectedType(first);
      setSelectedIds([]);
      setContactSearch("");
      setContacts([]);
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load initial list when type changes (uses cache to avoid duplicate requests)
  useEffect(() => {
    if (!open || selectedType === "manual" || !businessId) return;
    setContactSearch("");
    setSelectedIds([]);

    const cached = cache.current.get(selectedType);
    if (cached) { setContacts(cached); return; }

    let mounted = true;
    setContactsLoading(true);
    setContacts([]);
    fetchContacts(selectedType, businessId)
      .then(list => {
        if (!mounted) return;
        cache.current.set(selectedType, list);
        setContacts(list);
      })
      .catch(() => { if (mounted) setContacts([]); })
      .finally(() => { if (mounted) setContactsLoading(false); });
    return () => { mounted = false; };
  }, [open, selectedType, businessId]);

  // Debounced server-side search — runs on every search keystroke after 300ms
  useEffect(() => {
    if (selectedType === "manual" || !businessId) return;
    const q = contactSearch.trim();

    if (!q) {
      const cached = cache.current.get(selectedType);
      if (cached) setContacts(cached);
      return;
    }

    let mounted = true;
    const timer = setTimeout(() => {
      setContactsLoading(true);
      fetchContacts(selectedType, businessId, q)
        .then(list => { if (mounted) setContacts(list); })
        .catch(() => { if (mounted) setContacts([]); })
        .finally(() => { if (mounted) setContactsLoading(false); });
    }, 300);
    return () => { mounted = false; clearTimeout(timer); };
  }, [contactSearch]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeTypeDef = contactTypes.find(t => t.key === selectedType);
  const nameKey       = activeTypeDef?.nameKey  || "name";
  const emailKey      = activeTypeDef?.emailKey || "email";
  const singular      = activeTypeDef?.singular || "Contact";

  const allIds       = contacts.map(c => c._id);
  const allSelected  = allIds.length > 0 && allIds.every(id => selectedIds.includes(id));
  const someSelected = allIds.some(id => selectedIds.includes(id));
  const toggleAll    = () => {
    if (allSelected) setSelectedIds(prev => prev.filter(id => !allIds.includes(id)));
    else             setSelectedIds(prev => [...new Set([...prev, ...allIds])]);
  };

  const toggle = (id) => setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);

  const reset = () => { setSelectedIds([]); setManualEmail(""); setSubject(""); setBody(""); setContactSearch(""); setSending(false); };
  const handleClose = () => { reset(); onClose(); };

  const noEmailCount = selectedIds.filter(id => { const c = contacts.find(x => x._id === id); return c && !String(c[emailKey] || "").trim(); }).length;

  const handleSend = async () => {
    if (!subject.trim()) { toast.error("Subject is required."); return; }
    if (!body.trim()) { toast.error("Message body is required."); return; }
    if (selectedType === "manual" && !manualEmail.trim()) { toast.error("Enter an email address."); return; }
    if (selectedType !== "manual" && selectedIds.length === 0) { toast.error(`Select at least one ${singular.toLowerCase()}.`); return; }
    setSending(true);
    try {
      if (selectedType === "manual") {
        await adminRequests.post("/communications/test-email", {
          business: businessId,
          email: manualEmail.trim(),
          subject: subject.trim(),
          body: body.trim(),
        });
      } else {
        await adminRequests.post("/communications/send", {
          business: businessId,
          contextType: activeTypeDef.contextType,
          channel: "email",
          templateKey: activeTypeDef.templateKey,
          recordIds: selectedIds,
          customSubject: subject.trim(),
          customBody: body.trim(),
        });
      }
      toast.success("Email sent successfully.");
      onSent();
      handleClose();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to send email.");
    } finally {
      setSending(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[80] flex">
      <div className="absolute inset-0 bg-black/40" onClick={handleClose} />
      <div className="absolute inset-y-0 right-0 flex w-full max-w-[500px] flex-col bg-white shadow-2xl">
        <div className="flex shrink-0 items-center justify-between bg-[#0B3B2E] px-5 py-3">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#B7C9C0]">Compose</div>
            <div className="mt-0.5 text-sm font-extrabold text-white">New Email</div>
          </div>
          <button onClick={handleClose} className="flex h-7 w-7 items-center justify-center bg-white/10 text-white/80 hover:bg-white/20">
            <FaTimes size={12} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Send To dropdown — scales to any number of modules */}
          <AppSelect
            label="Send To"
            value={selectedType}
            onChange={(v) => setSelectedType(v ?? "manual")}
            options={[...contactTypes.map((t) => ({ value: t.key, label: t.label })), { value: "manual", label: "Manual Email Address" }]}
            size="md"
          />

          {selectedType === "manual" ? (
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1.5">Email Address</label>
              <input
                type="email"
                value={manualEmail}
                onChange={e => setManualEmail(e.target.value)}
                placeholder="recipient@example.com"
                className="w-full border border-slate-300 px-3 py-2 text-xs outline-none focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
              />
            </div>
          ) : (
            <div>
              <div className="flex items-center gap-2 mb-1.5">
                <button
                  onClick={toggleAll}
                  disabled={contacts.length === 0 || contactsLoading}
                  className={`flex h-5 w-5 shrink-0 items-center justify-center border-2 transition disabled:opacity-30 ${
                    allSelected ? "border-[#0B3B2E] bg-[#0B3B2E]" : someSelected ? "border-[#0B3B2E] bg-[#0B3B2E]/20" : "border-slate-300"
                  }`}
                  title={allSelected ? "Deselect all" : "Select all"}
                >
                  {allSelected && <FaCheckCircle size={9} className="text-white" />}
                </button>
                <label className="text-[10px] font-extrabold uppercase tracking-widest text-slate-500 cursor-pointer" onClick={toggleAll}>{singular}s</label>
                {selectedIds.length > 0 && (
                  <>
                    <span className="border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[9px] font-bold text-emerald-700">
                      {selectedIds.length} selected
                    </span>
                    <button onClick={() => setSelectedIds([])} className="ml-auto text-[10px] font-bold text-rose-500 hover:text-rose-700">Clear</button>
                  </>
                )}
              </div>

              <div className="mb-2 flex items-center gap-2 border border-slate-300 px-3 py-2">
                <FaSearch size={10} className="text-slate-400 shrink-0" />
                <input
                  value={contactSearch}
                  onChange={e => setContactSearch(e.target.value)}
                  placeholder={`Search ${singular.toLowerCase()}s…`}
                  className="flex-1 bg-transparent text-xs outline-none text-slate-700 placeholder-slate-400"
                />
                {contactSearch && (
                  <button onClick={() => setContactSearch("")} className="text-slate-400 hover:text-slate-600">
                    <FaTimesCircle size={10} />
                  </button>
                )}
                {contactsLoading && <Spinner size="sm" />}
              </div>

              <div className="max-h-[180px] overflow-y-auto border border-slate-200 divide-y divide-slate-100">
                {!contactsLoading && contacts.length === 0 ? (
                  <div className="py-5 text-center text-xs text-slate-400">
                    {contactSearch ? `No ${singular.toLowerCase()}s matching "${contactSearch}"` : `No ${singular.toLowerCase()}s found`}
                  </div>
                ) : contacts.map(c => {
                  const id    = c._id;
                  const name  = String(c[nameKey] || singular);
                  const email = String(c[emailKey] || "").trim();
                  const sel   = selectedIds.includes(id);
                  return (
                    <button key={id} onClick={() => toggle(id)}
                      className={`w-full flex items-center gap-3 px-3 py-2 text-left transition ${sel ? "bg-[#EDF5F1]" : "hover:bg-slate-50"}`}
                    >
                      <div className={`flex h-5 w-5 shrink-0 items-center justify-center border-2 transition ${sel ? "border-[#0B3B2E] bg-[#0B3B2E]" : "border-slate-300"}`}>
                        {sel && <FaCheckCircle size={9} className="text-white" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className={`truncate text-[11px] font-bold ${sel ? "text-[#0B3B2E]" : "text-slate-800"}`}>{name}</div>
                        {email
                          ? <div className="truncate text-[10px] text-slate-400">{email}</div>
                          : <div className="text-[10px] font-semibold text-amber-600">No email — will be blocked</div>
                        }
                      </div>
                    </button>
                  );
                })}
              </div>

              {noEmailCount > 0 && (
                <p className="mt-1.5 text-[10px] font-semibold text-amber-600">
                  {noEmailCount} selected {noEmailCount === 1 ? "contact has" : "contacts have"} no email and will be skipped.
                </p>
              )}
            </div>
          )}

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1.5">Subject</label>
            <input
              value={subject}
              onChange={e => setSubject(e.target.value)}
              placeholder="Email subject…"
              className="w-full border border-slate-300 px-3 py-2 text-xs outline-none focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
            />
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1.5">Message</label>
            <textarea
              value={body}
              onChange={e => setBody(e.target.value)}
              rows={6}
              placeholder="Type your email message here…"
              className="w-full border border-slate-300 px-3 py-2.5 text-xs outline-none resize-none focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
            />
          </div>
        </div>

        <div className="shrink-0 border-t border-slate-200 bg-slate-50 px-5 py-3 flex items-center justify-end gap-2">
          <button onClick={handleClose} className="border border-slate-300 bg-white px-4 py-2 text-[11px] font-bold text-slate-600 transition hover:bg-slate-100">Cancel</button>
          <button onClick={handleSend} disabled={sending || !subject.trim() || !body.trim()}
            className="inline-flex items-center gap-2 bg-[#FF8C00] px-5 py-2 text-[11px] font-bold text-white transition hover:bg-[#E67E00] disabled:opacity-40">
            {sending ? <Spinner size="sm" /> : <FaPaperPlane size={11} />}
            {sending ? "Sending…" : selectedIds.length > 0 ? `Send to ${selectedIds.length}` : "Send Email"}
          </button>
        </div>
      </div>
    </div>
  );
};

// ── Main page ─────────────────────────────────────────────────────────────────
const EmailManager = () => {
  const navigate = useNavigate();
  const confirm  = useConfirm();

  const { currentUser }    = useSelector(s => s.auth || {});
  const { currentCompany } = useSelector(s => s.company || {});

  const businessId = currentCompany?._id ||
    (typeof currentUser?.company === "string" ? currentUser.company : currentUser?.company?._id) || "";

  const hasPM           = hasCompanyModule(currentCompany, "propertyManagement");
  const hasHR            = hasCompanyModule(currentCompany, "hr");
  const hasPropertySale = hasCompanyModule(currentCompany, "propertySale");
  const hasInventory    = hasCompanyModule(currentCompany, "inventory");

  // Status tab + page live in tab state: they used to sit in the URL query, which the tab bar drops
  // when it navigates back (it restores the pathname only), so a revisit reset them while the
  // remembered search text stayed — a toolbar that no longer matched the rows.
  const [activeStatus, setActiveStatus] = useTabState("/communications/email:status", "");
  const [urlPage, setPage] = useTabState("/communications/email:page", 1);
  const setStatus = (s) => { setActiveStatus(s); setPage(1); };

  const [search, setSearch]                   = useTabState("/communications/email:search", "");
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  const [compose, setCompose]                 = useState(false);
  const [, setExpanded]                       = useState(null);
  const [loading, setLoading]                 = useState(false);
  const [deletingId, setDeletingId]           = useState(null);
  const [pageSize, setPageSize]               = useTabState("/communications/email:pageSize", DEFAULT_PAGE_SIZE);
  const [data, setData] = useState({
    logs: [],
    pagination: { page: 1, limit: DEFAULT_PAGE_SIZE, total: 0, pages: 1 },
    counts: { all: 0, sent: 0, failed: 0, pending: 0 },
  });

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      if (search !== debouncedSearch) setPage(1);
    }, 400);
    return () => clearTimeout(t);
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  const fetchLogsReqRef = useRef(0);
  const fetchLogs = useCallback(async () => {
    if (!businessId) return;
    const requestId = ++fetchLogsReqRef.current;
    setLoading(true);
    try {
      const params = new URLSearchParams({ business: businessId, limit: pageSize, page: urlPage });
      if (activeStatus)    params.set("status",  activeStatus);
      if (debouncedSearch) params.set("search",  debouncedSearch);
      const res = await adminRequests.get(`/communications/email-logs?${params}`);
      if (requestId !== fetchLogsReqRef.current) return; // superseded by a newer request
      const payload = res?.data;
      if (payload?.logs && payload?.pagination) {
        setData(payload);
      } else {
        const arr = Array.isArray(payload) ? payload : payload?.logs || [];
        setData(d => ({ ...d, logs: arr, pagination: { ...d.pagination, total: arr.length, pages: 1 } }));
      }
    } catch {
      toast.error("Failed to load email logs");
    } finally {
      if (requestId === fetchLogsReqRef.current) setLoading(false);
    }
  }, [businessId, urlPage, activeStatus, debouncedSearch, pageSize]);

  useEffect(() => { fetchLogs(); }, [fetchLogs]);

  const handleDeleteLog = async (logId) => {
    if (!(await confirm({ title: 'Delete Log Entry', message: 'Delete this log entry? This cannot be undone.', confirmText: 'Delete', isDangerous: true }))) return;
    setDeletingId(logId);
    try {
      await adminRequests.delete(`/communications/sms-logs/${logId}`);
      toast.success("Log entry deleted.");
      setExpanded(null);
      fetchLogs();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to delete log entry.");
    } finally {
      setDeletingId(null);
    }
  };

  const { logs, pagination, counts } = data;
  const { page: currentPage, total, pages } = pagination;

  return (
    <DashboardLayout lockContentScroll>
      <div className="flex h-full flex-col overflow-hidden bg-slate-50">

        {/* ── Header ────────────────────────────────────────────────────────── */}
        <div className="shrink-0">

          {/* Nav bar */}
          <div className="flex items-center justify-between gap-3 bg-[#0B3B2E] px-4 py-2">
            <div className="flex items-center gap-0.5">
              <button
                onClick={() => navigate("/communications/sms")}
                className="inline-flex items-center gap-1.5 border-b-2 border-transparent px-3 py-1.5 text-[11px] font-bold text-[#B7C9C0] transition hover:text-white"
              >
                <FaSms size={11} /> SMS
              </button>
              <button className="inline-flex items-center gap-1.5 border-b-2 border-[#FF8C00] px-3 py-1.5 text-[11px] font-bold text-white">
                <FaEnvelope size={11} /> Email
              </button>
            </div>
            <div className="flex items-center gap-2">
              <button onClick={fetchLogs} disabled={loading}
                className="inline-flex items-center gap-1.5 border border-white/20 bg-white/10 px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-white/20 disabled:opacity-50">
                <FaSyncAlt size={10} className={loading ? "animate-spin" : ""} /> Refresh
              </button>
              <button onClick={() => setCompose(true)}
                className="inline-flex items-center gap-1.5 bg-[#FF8C00] px-4 py-1.5 text-[11px] font-bold text-white transition hover:bg-[#E67E00]">
                <FaPlus size={10} /> Compose Email
              </button>
            </div>
          </div>

          {/* Filter bar */}
          <ListToolbar>
            {TABS.map(tab => {
              const count  = counts[tab.countKey] ?? 0;
              const active = activeStatus === tab.key;
              return (
                <ListToolbar.Button key={tab.key} variant={active ? 'primary' : 'outline'} onClick={() => setStatus(tab.key)}>
                  {tab.label}
                  {count > 0 && (
                    <span className={`ml-1 border px-1 py-0.5 text-[8px] font-bold ${active ? "border-white/30 bg-white/10 text-white" : "border-slate-200 bg-slate-100 text-slate-500"}`}>
                      {count.toLocaleString()}
                    </span>
                  )}
                </ListToolbar.Button>
              );
            })}

            <div className="relative ml-auto shrink-0">
              <FaSearch size={8} className="pointer-events-none absolute left-1.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <ListToolbar.Input
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search name, email, subject…"
                width="w-60"
                className="pl-5 pr-6"
              />
              {search && (
                <button onClick={() => { setSearch(""); setDebouncedSearch(""); }} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                  <FaTimesCircle size={10} />
                </button>
              )}
            </div>
          </ListToolbar>
        </div>

        {/* ── Table ────────────────────────────────────────────────────────── */}
        <MilikTable
          columns={[
            { label: "Recipient" },
            { label: "Email" },
            { label: "Subject" },
            { label: "Type" },
            { label: "Status", align: "center" },
            { label: "Sent", align: "right" },
          ]}
          rows={logs}
          rowKey="_id"
          loading={loading}
          empty={debouncedSearch ? `No emails match "${debouncedSearch}"` : "No email messages yet."}
          minWidth="700px"
          renderRow={(log) => (
            <>
              <td className="px-3 py-2">
                <span className="font-bold text-slate-900">{log.recipientName || "—"}</span>
              </td>
              <td className="px-3 py-2 text-slate-500 font-mono text-[11px]">
                {log.to || log.recipient || "—"}
              </td>
              <td className="px-3 py-2 max-w-[220px]">
                <p className="truncate text-slate-700 font-semibold">{log.subject || "—"}</p>
              </td>
              <td className="px-3 py-2">
                <span className="border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                  {(log.templateKey || log.templateName || log.type || "email").replace(/_/g, " ")}
                </span>
              </td>
              <td className="px-3 py-2 text-center">
                <StatusBadge status={log.status} map={STATUS_MAP} />
              </td>
              <td className="px-3 py-2 text-right">
                <p className="font-semibold text-slate-700">{fmtRel(log.sentAt || log.createdAt)}</p>
                <p className="text-[10px] text-slate-400">{fmtDateTime(log.sentAt || log.createdAt)}</p>
              </td>
            </>
          )}
          renderExpanded={(log) => (
            <div className="border border-[#B7C9C0] bg-white p-4 shadow-sm">
              <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4 mb-4">
                {[
                  { label: "Recipient",  value: log.recipientName || "—" },
                  { label: "Email",      value: log.to || log.recipient || "—" },
                  { label: "Provider",   value: log.provider || log.profileName || "—" },
                  { label: "Subject",    value: log.subject || "—" },
                ].map(({ label, value }) => (
                  <div key={label}>
                    <p className="text-[9px] font-bold uppercase tracking-wide text-slate-400">{label}</p>
                    <p className="mt-0.5 text-[11px] font-semibold text-slate-800 truncate">{value}</p>
                  </div>
                ))}
              </div>
              {log.body && (
                <div className="mb-3">
                  <p className="text-[9px] font-bold uppercase tracking-wide text-slate-400 mb-1">Message Body</p>
                  <p className="text-[11px] text-slate-700 leading-relaxed whitespace-pre-wrap">{log.body}</p>
                </div>
              )}
              {log.error && (
                <div className="flex items-start gap-2 border border-rose-200 bg-rose-50 px-3 py-2.5">
                  <FaExclamationTriangle size={11} className="mt-0.5 shrink-0 text-rose-500" />
                  <div>
                    <p className="text-[9px] font-bold uppercase tracking-wide text-rose-500">Error</p>
                    <p className="mt-0.5 text-[11px] text-rose-700">{log.error}</p>
                  </div>
                </div>
              )}
              {(log.status !== "sent" || log.isTest) && (
                <div className="mt-3 flex justify-end">
                  <button
                    onClick={e => { e.stopPropagation(); handleDeleteLog(log._id); }}
                    disabled={deletingId === log._id}
                    className="inline-flex items-center gap-1.5 border border-rose-300 bg-rose-50 px-3 py-1.5 text-[10px] font-bold text-rose-600 transition hover:bg-rose-100 disabled:opacity-50"
                  >
                    {deletingId === log._id ? <Spinner size="sm" /> : <FaTrash size={9} />}
                    {deletingId === log._id ? "Deleting…" : "Delete Entry"}
                  </button>
                </div>
              )}
            </div>
          )}
        />

        {/* ── Pagination footer ─────────────────────────────────────────────── */}
        <PaginationBar
          page={currentPage}
          pages={pages}
          total={total}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(n) => { setPageSize(n); setPage(1); }}
          loading={loading}
          label="emails"
        />
      </div>

      <ComposePanel
        open={compose}
        onClose={() => setCompose(false)}
        businessId={businessId}
        hasPM={hasPM}
        hasHR={hasHR}
        hasPropertySale={hasPropertySale}
        hasInventory={hasInventory}
        onSent={fetchLogs}
      />
    </DashboardLayout>
  );
};

export default EmailManager;

// Credit customers (/inventory/credit-customers): who owes for till sales put on credit, how old the debt
// is, and the payments they bring in later. A payment clears their oldest receipts first (or the ones
// picked) and posts Dr the cash / bank / M-Pesa account / Cr POS Trade Debtors (1280). The Books chip
// checks that 1280 holds exactly what the customers owe.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { FaBan, FaFileInvoice, FaMoneyBillWave, FaPrint, FaRedoAlt, FaTachometerAlt } from "react-icons/fa";
import { toast } from "react-toastify";
import { selectCurrentCompany, selectCurrentUser } from "../../redux/selectors";
import InventoryShell from "./InventoryShell";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import PaginationBar from "../../components/PaginationBar";
import AppSelect from "../../components/common/AppSelect";
import CurrencyInput from "../../components/common/CurrencyInput";
import Modal from "../../components/common/Modal";
import TextArea from "../../components/common/TextArea";
import { useTabState } from "../../hooks/useTabState";
import { usePagedList } from "../../hooks/usePagedList";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import useDebounce from "../../hooks/useDebounce";
import { hasCompanyPermission } from "../../utils/permissions";
import { inventoryApi, inventoryPages, toPage, todayISO } from "../../services/inventoryApi";
import {
  NS_PAGE_SIZE, Section, Field, Pill, inputClass, cell, cellLast, actionBtn, actionBtnDanger, footerBtn, footerPrimary, footerDanger,
} from "./invUi";
import { apiError, activeBusinessId, fmtAmt, fmtDateShort, personName } from "./invHelpers";
import { printInvList, fetchAllForPrint } from "./invPrint";

const CUSTOMERS_NS = "/inventory/credit-customers";
const PAYMENTS_NS = "/inventory/credit-payments";
const STATUS_OPTIONS = [{ value: "", label: "Owing" }, { value: "all", label: "All credit customers" }];
const PAY_STATUS_OPTIONS = [{ value: "", label: "Received" }, { value: "voided", label: "Voided" }];
const defaultFilters = () => ({ search: "", status: "", payStatus: "", from: "", to: "" });

const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const money = (v) => (Number(v) > 0.004 ? fmtAmt(v) : "-");
const who = (c) => c.customerName || c.customerPhone || "-";
const smallTable = "w-full table-fixed text-xs";
const smallHead = "bg-slate-50 text-[10px] font-black uppercase tracking-wide text-slate-600";

const CUSTOMER_COLUMNS = [
  { label: "Customer" },
  { label: "Receipts owing", align: "right", width: "9%" },
  { label: "Owing since", width: "10%" },
  { label: "0–30 days", align: "right", width: "10%" },
  { label: "31–60", align: "right", width: "9%" },
  { label: "61–90", align: "right", width: "9%" },
  { label: "Over 90", align: "right", width: "9%" },
  { label: "Limit", align: "right", width: "10%" },
  { label: "Owed", align: "right", width: "11%" },
];
const PAYMENT_COLUMNS = [
  { label: "Date", width: "9%" },
  { label: "Payment", width: "9%" },
  { label: "Customer" },
  { label: "Received into", width: "15%" },
  { label: "For receipts", width: "17%" },
  { label: "By", width: "11%" },
  { label: "Amount", align: "right", width: "10%" },
];

// Oldest receipts first, as far as the amount goes.
const spreadOldestFirst = (sales, amount) => {
  let left = r2(amount);
  const out = {};
  for (const s of sales) {
    const part = r2(Math.min(Math.max(left, 0), s.balance));
    out[s._id] = part > 0 ? String(part) : "";
    left = r2(left - part);
  }
  return out;
};

// ── Receive a payment from one customer ──────────────────────────────────────
const ReceiveModal = ({ customerKey, onClose, onChanged }) => {
  const blank = () => ({ amount: "", cashbookAccountId: "", paymentDate: todayISO(), reference: "", notes: "" });
  const [form, setForm] = useState(blank);
  const [parts, setParts] = useState({}); // saleId -> amount typed
  const [picked, setPicked] = useState(false); // the person changed the split themselves
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const { data, isFetching, refetch, error } = useQuery({
    queryKey: ["inv-credit-customer", customerKey],
    queryFn: () => inventoryApi.getCreditCustomer(customerKey),
    staleTime: 0,
  });
  const { data: cashbooks = [] } = useQuery({
    queryKey: ["inv-credit-cashbooks"],
    queryFn: () => inventoryApi.listCreditCashbooks(),
    staleTime: 10 * 60_000,
  });
  const cashbookOptions = useMemo(() => cashbooks.map((a) => ({ value: a._id, label: `${a.code} · ${a.name}` })), [cashbooks]);
  useEffect(() => { if (error) toast.error(apiError(error, "Could not load the customer")); }, [error]);

  const customer = data?.customer;
  const openSales = useMemo(() => data?.openSales ?? [], [data]);
  const owed = r2(openSales.reduce((s, x) => s + x.balance, 0));
  const applied = r2(Object.values(parts).reduce((s, v) => s + Number(v || 0), 0));

  // the whole balance once it loads; typing an amount spreads it oldest first until a row is edited
  useEffect(() => {
    if (!openSales.length) return;
    setForm((f) => (f.amount ? f : { ...f, amount: String(owed) }));
    setParts((p) => (Object.keys(p).length ? p : spreadOldestFirst(openSales, owed)));
  }, [openSales, owed]);
  const setAmount = (v) => {
    set("amount", v);
    setPicked(false);
    setParts(spreadOldestFirst(openSales, Number(v || 0)));
  };
  const setPart = (id, v) => { setPicked(true); setParts((p) => ({ ...p, [id]: v })); };

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    const amount = r2(form.amount);
    if (!(amount > 0)) { toast.error("Enter an amount above zero"); return; }
    if (amount > owed + 0.005) { toast.error(`The customer owes KES ${fmtAmt(owed)}`); return; }
    if (!form.cashbookAccountId) { toast.error("Pick the account the money went into"); return; }
    if (!form.paymentDate) { toast.error("Enter the payment date"); return; }
    if (Math.abs(applied - amount) > 0.005) { toast.error(`The receipts add up to KES ${fmtAmt(applied)}, not KES ${fmtAmt(amount)}`); return; }
    setSaving(true);
    try {
      await inventoryApi.createCreditPayment({
        customerKey,
        amount,
        cashbookAccountId: form.cashbookAccountId,
        paymentDate: form.paymentDate,
        reference: form.reference.trim(),
        notes: form.notes.trim(),
        ...(picked ? { allocations: openSales.filter((s) => Number(parts[s._id] || 0) > 0).map((s) => ({ sale: s._id, amount: r2(parts[s._id]) })) } : {}),
      });
      toast.success("Payment received");
      onChanged();
      onClose();
    } catch (err) {
      toast.error(apiError(err, "Could not record the payment"));
      refetch();
    } finally { setSaving(false); }
  };

  return (
    <Modal
      title={`Receive payment · ${customer ? who(customer) : "…"}`}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          <button type="submit" form="inv-credit-pay-form" disabled={saving || !openSales.length} className={footerPrimary}>
            <FaMoneyBillWave size={10} /> {saving ? "Posting…" : "Receive payment"}
          </button>
        </>
      }
    >
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-1">
          <ListToolbar.Stat label="Customer" value={customer ? who(customer) : "-"} />
          {customer?.customerPhone && customer.customerName && <ListToolbar.Stat label="Phone" value={customer.customerPhone} />}
          <ListToolbar.Stat label="Owes" value={`KES ${fmtAmt(owed)}`} tone={owed > 0 ? "warn" : "neutral"} />
          <ListToolbar.Stat label="Receipts" value={openSales.length} />
        </div>

        <Section title="Payment">
          <form id="inv-credit-pay-form" onSubmit={save} className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <Field label="Amount" required>
              <CurrencyInput value={form.amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <Field label="Date" required>
              <input type="date" className={inputClass} value={form.paymentDate} max={todayISO()} onChange={(e) => set("paymentDate", e.target.value)} />
            </Field>
            <Field label="Received into" required className="col-span-2">
              <AppSelect value={form.cashbookAccountId} onChange={(v) => set("cashbookAccountId", v ?? "")} options={cashbookOptions} placeholder="Cash, bank or M-Pesa account" searchable size="sm" />
            </Field>
            <Field label="Reference" className="col-span-2">
              <input className={inputClass} value={form.reference} onChange={(e) => set("reference", e.target.value)} placeholder="M-Pesa code / cheque / EFT ref" />
            </Field>
            <Field label="Notes" className="col-span-2">
              <TextArea maxLength={1000} value={form.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Optional" />
            </Field>
          </form>
        </Section>

        <Section
          title="Receipts it pays"
          bodyClass="p-0"
          right={<span className={`text-[11px] font-bold ${Math.abs(applied - r2(form.amount)) > 0.005 ? "text-red-600" : "text-slate-600"}`}>Applied KES {fmtAmt(applied)}</span>}
        >
          {!openSales.length ? (
            <p className="px-3 py-2 text-xs text-slate-600">{isFetching ? "Loading…" : "Nothing owed."}</p>
          ) : (
            <div className="max-h-64 overflow-auto">
              <table className={smallTable}>
                <thead className={smallHead}>
                  <tr>
                    <th className="w-28 px-2 py-1 text-left">Receipt</th>
                    <th className="w-24 px-2 py-1 text-left">Date</th>
                    <th className="px-2 py-1 text-right">On credit</th>
                    <th className="px-2 py-1 text-right">Paid / returned</th>
                    <th className="px-2 py-1 text-right">Owes</th>
                    <th className="w-32 px-2 py-1 text-right">Pay now</th>
                  </tr>
                </thead>
                <tbody>
                  {openSales.map((s) => (
                    <tr key={s._id} className="border-t border-slate-100">
                      <td className="truncate px-2 py-1 font-semibold text-slate-900">{s.receiptNumber}</td>
                      <td className="px-2 py-1 text-slate-700">{fmtDateShort(s.createdAt)}</td>
                      <td className="px-2 py-1 text-right tabular-nums text-slate-700">{fmtAmt(s.credit)}</td>
                      <td className="px-2 py-1 text-right tabular-nums text-slate-700">{money(r2(s.paid + s.returned))}</td>
                      <td className="px-2 py-1 text-right font-semibold tabular-nums text-slate-900">{fmtAmt(s.balance)}</td>
                      <td className="px-1 py-0.5"><CurrencyInput value={parts[s._id] ?? ""} onChange={(e) => setPart(s._id, e.target.value)} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      </div>
    </Modal>
  );
};

// ── Void a payment ───────────────────────────────────────────────────────────
const VoidModal = ({ payment, onClose, onDone }) => {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!reason.trim()) { toast.error("Enter the reason"); return; }
    setBusy(true);
    try {
      await inventoryApi.voidCreditPayment(payment._id, reason.trim());
      toast.success("Payment voided — the customer owes it again");
      onDone();
      onClose();
    } catch (err) {
      toast.error(apiError(err, "Could not void the payment"));
    } finally { setBusy(false); }
  };
  return (
    <Modal
      title={`Void payment · ${payment.paymentNumber}`}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          <button type="button" onClick={submit} disabled={busy || !reason.trim()} className={footerDanger}>{busy ? "Voiding…" : "Void"}</button>
        </>
      }
    >
      <p className="mb-2 text-xs text-slate-700">
        KES {fmtAmt(payment.amount)} from {who(payment)} goes back on {payment.allocations?.map((a) => a.receiptNumber).join(", ") || "their receipts"}, and its journal is reversed.
      </p>
      <Field label="Reason" required>
        <TextArea autoFocus minRows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Cheque bounced" />
      </Field>
    </Modal>
  );
};

// ── Credit limit (blank = no limit) ────────────────────────────────────────────
// Going over it at the till needs a manager's PIN (someone with "Set credit limits").
const LimitModal = ({ customer, onClose, onDone }) => {
  const [value, setValue] = useState(customer.creditLimit ?? "");
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e?.preventDefault();
    const n = String(value).trim() === "" ? null : Number(value);
    if (n !== null && (!Number.isFinite(n) || n < 0)) { toast.error("Enter a limit of zero or more, or leave it blank"); return; }
    setBusy(true);
    try {
      await inventoryApi.setCreditLimit(customer.key, n);
      toast.success(n === null ? "Credit limit removed" : `Credit limit set to KES ${fmtAmt(n)}`);
      onDone();
      onClose();
    } catch (err) {
      toast.error(apiError(err, "Could not save the limit"));
    } finally { setBusy(false); }
  };
  return (
    <Modal
      title={`Credit limit · ${who(customer)}`}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          <button type="submit" form="inv-credit-limit-form" disabled={busy} className={footerPrimary}>{busy ? "Saving…" : "Save"}</button>
        </>
      }
    >
      <form id="inv-credit-limit-form" onSubmit={submit}>
        <p className="mb-2 text-xs text-slate-700">
          Owes KES {fmtAmt(customer.balance)} now. A sale that takes them past the limit needs a manager's PIN at the till.
        </p>
        <Field label="Most they may owe (KES)">
          <CurrencyInput autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder="Blank = no limit" />
        </Field>
      </form>
    </Modal>
  );
};

// ── Page ──────────────────────────────────────────────────────────────────────
// Two pages on one body: Credit Customers (who owes) and, with mode="payments", Credit Payments (money in).
const InvCreditCustomers = ({ mode = "customers" }) => {
  const company = useSelector(selectCurrentCompany);
  const currentUser = useSelector(selectCurrentUser);
  const business = activeBusinessId(company);
  const navigate = useNavigate();
  const canReceive = hasCompanyPermission(currentUser, company, "pos-credit", "receive", "inventory");
  const canVoid = hasCompanyPermission(currentUser, company, "pos-credit", "void", "inventory");
  const canLimit = hasCompanyPermission(currentUser, company, "pos-credit", "limit", "inventory");
  const isPayments = mode === "payments";
  const NS = isPayments ? PAYMENTS_NS : CUSTOMERS_NS;

  const [filters, setFilters] = useTabState(`${NS}:filters`, defaultFilters);
  const [page, setPage] = useTabState(`${NS}:page`, 1);
  const [pageSize, setPageSize] = useTabState(`${NS}:pageSize`, NS_PAGE_SIZE);
  const [modal, setModal] = useState(null);
  const [printing, setPrinting] = useState(false);

  const search = useDebounce(filters.search, 350);
  const setF = useCallback((k, v) => setFilters((p) => ({ ...p, [k]: v })), [setFilters]);
  useChangeEffect(() => setPage(1), [search, filters.status, filters.payStatus, filters.from, filters.to, pageSize]);

  const params = useMemo(() => {
    if (!business) return null;
    return isPayments
      ? { business, view: "payments", status: filters.payStatus || undefined, from: filters.from || undefined, to: filters.to || undefined, page, limit: pageSize }
      : { business, view: "customers", search: search || undefined, status: filters.status || undefined, page, limit: pageSize };
  }, [business, isPayments, search, filters.status, filters.payStatus, filters.from, filters.to, page, pageSize]);
  const fetchPage = useCallback(({ business: _b, view, ...p }, opts) =>
    (view === "payments" ? inventoryPages.creditPayments : inventoryPages.creditCustomers)(p, opts).then(toPage), []);
  const onError = useCallback(() => toast.error("Could not load credit customers"), []);
  const { rows, total, pages, meta: summary, loading, reload, prefetchPage } = usePagedList(NS, params, fetchPage, { onError });

  const openStatement = useCallback((c) => navigate(`${CUSTOMERS_NS}/statement?key=${encodeURIComponent(c.key || c.customerKey)}`, { state: { tabTitle: `${who(c)} statement` } }), [navigate]);

  const renderCustomer = useCallback((c) => (
    <>
      <td className={`${cell} truncate normal-case`} title={[c.customerName, c.customerPhone].filter(Boolean).join(" · ")}>
        <span className="font-semibold text-slate-900">{c.customerName || c.customerPhone}</span>
        {c.customerName && c.customerPhone && <span className="ml-1.5 text-slate-500">· {c.customerPhone}</span>}
        {c.overLimit && <span className="ml-1.5"><Pill tone="red">Over limit</Pill></span>}
      </td>
      <td className={`${cell} text-right tabular-nums text-slate-700`}>{c.openSales || "-"}</td>
      <td className={`${cell} text-slate-700`}>{c.oldestOpen ? fmtDateShort(c.oldestOpen) : "-"}</td>
      <td className={`${cell} text-right tabular-nums text-slate-700`}>{money(c.aging?.current)}</td>
      <td className={`${cell} text-right tabular-nums text-slate-700`}>{money(c.aging?.d31_60)}</td>
      <td className={`${cell} text-right tabular-nums ${c.aging?.d61_90 > 0 ? "text-orange-700" : "text-slate-700"}`}>{money(c.aging?.d61_90)}</td>
      <td className={`${cell} text-right tabular-nums ${c.aging?.over90 > 0 ? "font-semibold text-red-700" : "text-slate-700"}`}>{money(c.aging?.over90)}</td>
      <td className={`${cell} text-right tabular-nums ${c.overLimit ? "font-semibold text-red-700" : "text-slate-700"}`}>{c.creditLimit === null || c.creditLimit === undefined ? "-" : fmtAmt(c.creditLimit)}</td>
      <td className={`${cellLast} text-right font-bold tabular-nums text-slate-900`}>{fmtAmt(c.balance)}</td>
    </>
  ), []);
  const renderPayment = useCallback((p) => (
    <>
      <td className={`${cell} text-slate-600`}>{fmtDateShort(p.paymentDate)}</td>
      <td className={`${cell} truncate font-bold text-slate-900`}>
        {p.paymentNumber}{p.status === "voided" && <span className="ml-1.5"><Pill tone="red" title={p.voidReason || undefined}>Voided</Pill></span>}
      </td>
      <td className={`${cell} truncate normal-case`}>
        <span className="font-semibold text-slate-900">{who(p)}</span>
        {p.customerName && p.customerPhone && <span className="ml-1.5 text-slate-500">· {p.customerPhone}</span>}
      </td>
      <td className={`${cell} truncate normal-case text-slate-700`} title={p.reference || undefined}>
        {p.cashbookAccountName || "-"}{p.reference && <span className="ml-1.5 text-slate-500">· {p.reference}</span>}
      </td>
      <td className={`${cell} truncate text-slate-700`}>{(p.allocations || []).map((a) => a.receiptNumber).join(", ") || "-"}</td>
      <td className={`${cell} truncate normal-case text-slate-700`}>{personName(p.createdBy)}</td>
      <td className={`${cellLast} text-right font-bold tabular-nums ${p.status === "voided" ? "text-slate-400 line-through" : "text-slate-900"}`}>{fmtAmt(p.amount)}</td>
    </>
  ), []);

  const renderActions = useCallback((row) => (isPayments ? (
    <div className="flex items-center justify-end gap-0.5">
      <button type="button" title="Statement" onClick={() => openStatement(row)} className={actionBtn}><FaFileInvoice size={12} /></button>
      {canVoid && row.status === "confirmed" && (
        <button type="button" title="Void payment" onClick={() => setModal({ kind: "void", payment: row })} className={actionBtnDanger}><FaBan size={11} /></button>
      )}
    </div>
  ) : (
    <div className="flex items-center justify-end gap-0.5">
      {canReceive && row.balance > 0.004 && (
        <button type="button" title="Receive payment" onClick={() => setModal({ kind: "receive", key: row.key })} className={actionBtn}><FaMoneyBillWave size={12} /></button>
      )}
      {canLimit && (
        <button type="button" title="Set credit limit" onClick={() => setModal({ kind: "limit", customer: row })} className={actionBtn}><FaTachometerAlt size={11} /></button>
      )}
      <button type="button" title="Statement" onClick={() => openStatement(row)} className={actionBtn}><FaFileInvoice size={12} /></button>
    </div>
  )), [isPayments, canReceive, canVoid, canLimit, openStatement]);

  const print = async () => {
    setPrinting(true);
    const pg = await fetchAllForPrint(isPayments ? inventoryPages.creditPayments : inventoryPages.creditCustomers, (({ business: _b, view: _v, ...p }) => p)(params));
    setPrinting(false);
    if (!pg) return;
    if (isPayments) {
      printInvList({
        title: "Credit customer payments",
        kicker: "Point of Sale",
        subtitle: filters.from || filters.to ? `${filters.from ? fmtDateShort(filters.from) : "Start"} to ${filters.to ? fmtDateShort(filters.to) : "today"}` : "All dates",
        company,
        summaryItems: [["Payments", String(total)]],
        columns: [
          { label: "Date", value: (p) => fmtDateShort(p.paymentDate) },
          { label: "Payment", bold: true, value: (p) => `${p.paymentNumber}${p.status === "voided" ? " (voided)" : ""}` },
          { label: "Customer", value: (p) => [p.customerName, p.customerPhone].filter(Boolean).join(" · ") },
          { label: "Received into", value: (p) => [p.cashbookAccountName, p.reference].filter(Boolean).join(" · ") },
          { label: "For receipts", value: (p) => (p.allocations || []).map((a) => a.receiptNumber).join(", ") },
          { label: "Amount (KES)", align: "right", bold: true, value: (p) => fmtAmt(p.amount), sum: (p) => (p.status === "voided" ? 0 : Number(p.amount || 0)), format: fmtAmt },
        ],
        rows: pg.data,
        noun: ["payment", "payments"],
      });
      return;
    }
    printInvList({
      title: "Credit customers — what they owe",
      kicker: "Point of Sale",
      subtitle: `As at ${fmtDateShort(new Date())}`,
      company,
      filters: [["Search", search]],
      summaryItems: [
        ["Owed", `KES ${fmtAmt(summary?.owed)}`],
        ["0–30 days", `KES ${fmtAmt(summary?.aging?.current)}`],
        ["31–90 days", `KES ${fmtAmt(r2((summary?.aging?.d31_60 || 0) + (summary?.aging?.d61_90 || 0)))}`],
        ["Over 90 days", `KES ${fmtAmt(summary?.aging?.over90)}`],
      ],
      columns: [
        { label: "Customer", bold: true, value: (c) => [c.customerName, c.customerPhone].filter(Boolean).join(" · ") },
        { label: "Receipts", align: "right", value: (c) => String(c.openSales || 0) },
        { label: "Owing since", value: (c) => (c.oldestOpen ? fmtDateShort(c.oldestOpen) : "") },
        { label: "0–30", align: "right", value: (c) => money(c.aging?.current) },
        { label: "31–60", align: "right", value: (c) => money(c.aging?.d31_60) },
        { label: "61–90", align: "right", value: (c) => money(c.aging?.d61_90) },
        { label: "Over 90", align: "right", value: (c) => money(c.aging?.over90) },
        { label: "Limit", align: "right", value: (c) => (c.creditLimit === null || c.creditLimit === undefined ? "-" : fmtAmt(c.creditLimit)) },
        { label: "Owed (KES)", align: "right", bold: true, value: (c) => fmtAmt(c.balance), sum: (c) => Number(c.balance || 0), format: fmtAmt },
      ],
      rows: pg.data,
      noun: ["customer", "customers"],
    });
  };

  const booksOff = summary && Math.abs(summary.booksDifference || 0) >= 1;
  const hasFilters = isPayments ? !!(filters.payStatus || filters.from || filters.to) : !!(filters.search || filters.status);

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        {!isPayments && summary && (
          <>
            <ListToolbar.Stat label="Owed" value={`KES ${fmtAmt(summary.owed)}`} />
            <ListToolbar.Stat label="Customers" value={summary.customers} />
            {summary.aging?.over90 > 0 && <ListToolbar.Stat label="Over 90 days" value={`KES ${fmtAmt(summary.aging.over90)}`} tone="warn" />}
            <ListToolbar.Stat
              label={booksOff ? "Books differ" : "Books"}
              value={booksOff ? `KES ${fmtAmt(summary.booksDifference)}` : `KES ${fmtAmt(summary.booksValue)} ✓`}
              tone={booksOff ? "bad" : "neutral"}
              title={booksOff
                ? `POS Trade Debtors (1280) holds KES ${fmtAmt(summary.booksValue)}, which is KES ${fmtAmt(Math.abs(summary.booksDifference))} ${summary.booksDifference > 0 ? "more" : "less"} than customers owe. Tell support.`
                : "POS Trade Debtors (1280) matches what customers owe"}
            />
          </>
        )}
        {isPayments && <ListToolbar.Stat label="Payments" value={total} />}
        <ListToolbar.Divider />
        {isPayments ? (
          <>
            <AppSelect value={filters.payStatus} onChange={(v) => setF("payStatus", v ?? "")} options={PAY_STATUS_OPTIONS} compact />
            <ListToolbar.DateRange from={filters.from} to={filters.to} onChange={({ from, to }) => setFilters((p) => ({ ...p, from, to }))} />
          </>
        ) : (
          <>
            <ListToolbar.Input width="w-[190px]" placeholder="Customer name or phone…" value={filters.search} onChange={(e) => setF("search", e.target.value)} />
            <AppSelect value={filters.status} onChange={(v) => setF("status", v ?? "")} options={STATUS_OPTIONS} compact />
          </>
        )}
        {hasFilters && <ListToolbar.Button onClick={() => setFilters(defaultFilters())} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={reload} icon={FaRedoAlt} variant="outline" iconClassName={loading ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
        <ListToolbar.Button onClick={print} icon={FaPrint} variant="outline" disabled={printing || !total}>{printing ? "Preparing…" : "Print"}</ListToolbar.Button>
      </ListToolbar>

      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={isPayments ? PAYMENT_COLUMNS : CUSTOMER_COLUMNS}
          rows={rows}
          rowKey={isPayments ? "_id" : "key"}
          loading={loading && rows.length === 0}
          refreshing={loading && rows.length > 0}
          tableFixed
          minWidth="980px"
          actionsWidth={isPayments ? "72px" : "96px"}
          empty={isPayments
            ? (hasFilters ? "No payments match these filters." : "No payments received from credit customers yet.")
            : (hasFilters ? "No credit customers match these filters." : "Nobody owes anything. Sales put on credit at the till show here.")}
          renderRow={isPayments ? renderPayment : renderCustomer}
          renderActions={renderActions}
        />
        <PaginationBar
          page={page}
          pages={pages}
          total={total}
          label={isPayments ? "payments" : "customers"}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          loading={loading}
          onPrefetch={prefetchPage}
        />
      </div>

      {modal?.kind === "receive" && <ReceiveModal customerKey={modal.key} onClose={() => setModal(null)} onChanged={reload} />}
      {modal?.kind === "void" && <VoidModal payment={modal.payment} onClose={() => setModal(null)} onDone={reload} />}
      {modal?.kind === "limit" && <LimitModal customer={modal.customer} onClose={() => setModal(null)} onDone={reload} />}
    </InventoryShell>
  );
};

export default InvCreditCustomers;

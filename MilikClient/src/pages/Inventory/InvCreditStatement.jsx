// Credit customer statement (/inventory/credit-customers/statement?key=…): every sale they took on
// credit, credit taken off by returns, and their payments (voided ones stay, with the reversal), with a
// running balance. Shown in the shared StatementLedgerTab and printed like the Supplier statement.
import React, { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useSelector } from "react-redux";
import { useQuery } from "@tanstack/react-query";
import { FaPrint } from "react-icons/fa";
import { toast } from "react-toastify";
import InventoryShell from "./InventoryShell";
import ListToolbar from "../../components/common/ListToolbar";
import StatementLedgerTab from "../../components/common/StatementLedgerTab";
import { selectCurrentCompany } from "../../redux/selectors";
import { inventoryApi, todayISO } from "../../services/inventoryApi";
import { printTabularList } from "../../utils/printKit";
import { fmtDate } from "../../utils/dates";
import { apiError, fmtAmt } from "./invHelpers";

const ALL_TIME = "2000-01-01";
const TYPE_OPTIONS = [
  { value: "CHARGE", label: "Credit sales" },
  { value: "PAYMENT", label: "Payments" },
  { value: "CREDIT_NOTE", label: "Returns" },
  { value: "DEBIT_NOTE", label: "Voided payments" },
];
const TYPE_META = {
  CHARGE: { label: "Sale", cls: "border-slate-200 bg-slate-50 text-slate-600" },
  PAYMENT: { label: "Payment", cls: "border-emerald-200 bg-emerald-50 text-emerald-700" },
  CREDIT_NOTE: { label: "Return", cls: "border-sky-200 bg-sky-50 text-sky-700" },
  DEBIT_NOTE: { label: "Voided", cls: "border-red-200 bg-red-50 text-red-700" },
};

const InvCreditStatement = () => {
  const [params] = useSearchParams();
  const key = params.get("key") || "";
  const company = useSelector(selectCurrentCompany);
  const [from, setFrom] = useState(ALL_TIME);
  const [to, setTo] = useState(todayISO());
  const [typeFilter, setTypeFilter] = useState("ALL");

  // the whole history comes once; the dates and type only filter it on screen
  const { data: statement = null, error: loadError, isFetching } = useQuery({
    queryKey: ["inv-credit-statement", key],
    queryFn: () => inventoryApi.getCreditStatement(key),
    enabled: !!key,
    staleTime: 0, // money owed: the cached copy paints, a fresh one always follows
  });
  const error = !key ? "No customer chosen" : loadError ? apiError(loadError, "Could not load the statement") : "";
  useEffect(() => { if (loadError) toast.error(error); }, [loadError, error]);
  const customer = statement?.customer;
  const name = customer?.customerName || customer?.customerPhone || "";

  // what the print shows matches the screen: the range, and the balance brought forward into it
  const inRange = useMemo(() => {
    const all = statement?.transactions || [];
    const start = new Date(`${from}T00:00:00`);
    const end = new Date(`${to}T23:59:59`);
    const before = all.filter((t) => new Date(t.date) < start);
    const opening = before.length ? before[before.length - 1].balance : 0;
    return { opening, rows: all.filter((t) => { const d = new Date(t.date); return d >= start && d <= end; }) };
  }, [statement, from, to]);

  const print = () => {
    const { opening, rows } = inRange;
    const ok = printTabularList({
      company,
      title: `Statement — ${name}`,
      kicker: "Customer statement",
      orientation: "portrait",
      subtitle: `${from === ALL_TIME ? "All activity" : fmtDate(from)} – ${fmtDate(to)}${customer?.customerName && customer?.customerPhone ? ` · ${customer.customerPhone}` : ""}`,
      summaryItems: [
        ["Opening balance", fmtAmt(opening)],
        ["Credit sales", fmtAmt(rows.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0))],
        ["Paid & returned", fmtAmt(-rows.filter((t) => t.amount < 0).reduce((s, t) => s + t.amount, 0))],
        ["Balance due", fmtAmt(rows.length ? rows[rows.length - 1].balance : opening)],
      ],
      columns: [
        { label: "Date", value: (t) => (t.opening ? "" : fmtDate(t.date)) },
        { label: "Type", value: (t) => (t.opening ? "" : t.kind) },
        { label: "Description", value: (t) => t.description },
        { label: "Charged", align: "right", value: (t) => (!t.opening && t.amount > 0 ? fmtAmt(t.amount) : "") },
        { label: "Paid / returned", align: "right", value: (t) => (!t.opening && t.amount < 0 ? fmtAmt(-t.amount) : "") },
        { label: "Balance", align: "right", value: (t) => fmtAmt(t.balance) },
      ],
      rows: [{ opening: true, description: "Opening balance", balance: opening }, ...rows],
    });
    if (!ok) toast.error("Pop-up blocked — allow pop-ups for this site to print");
  };

  return (
    <InventoryShell>
      {!statement ? (
        <div className="flex flex-1 items-center justify-center border border-slate-200 bg-white text-sm text-slate-600">{error || "Loading statement…"}</div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white">
          <ListToolbar>
            <span className="text-xs font-black uppercase tracking-wide text-slate-900">{name}</span>
            {customer?.customerName && customer?.customerPhone && <span className="text-xs text-slate-500">· {customer.customerPhone}</span>}
            <ListToolbar.Divider />
            <ListToolbar.Stat label="Owes" value={`KES ${fmtAmt(statement.currentBalance)}`} tone={statement.currentBalance > 0.004 ? "warn" : "neutral"} />
            <ListToolbar.Divider />
            <ListToolbar.Button variant="outline" icon={FaPrint} onClick={print}>Print / PDF</ListToolbar.Button>
          </ListToolbar>
          <div className="min-h-0 flex-1 overflow-auto">
            <StatementLedgerTab
              statementData={statement}
              refreshing={isFetching}
              extraKpi={{ label: "Owes now", value: `KES ${fmtAmt(statement.currentBalance)}`, color: "text-white" }}
              typeOptions={TYPE_OPTIONS}
              typeMeta={TYPE_META}
              from={from}
              to={to}
              typeFilter={typeFilter}
              onFromChange={setFrom}
              onToChange={setTo}
              onTypeFilterChange={setTypeFilter}
            />
          </div>
        </div>
      )}
    </InventoryShell>
  );
};

export default InvCreditStatement;

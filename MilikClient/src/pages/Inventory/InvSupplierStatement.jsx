// Supplier statement (/inventory/suppliers/:id/statement): what we owe a supplier, line by line, with a
// running balance. Read from their payable account in the books (server: getSupplierStatement), shown in
// the shared StatementLedgerTab and printed with the house print layout — the same as the Client statement.
import React, { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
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
  { value: "CHARGE", label: "Deliveries & charges" },
  { value: "PAYMENT", label: "Payments" },
  { value: "CREDIT_NOTE", label: "Reversals" },
];
const TYPE_META = {
  CHARGE: { label: "Bill", cls: "border-slate-200 bg-slate-50 text-slate-600" },
  PAYMENT: { label: "Payment", cls: "border-emerald-200 bg-emerald-50 text-emerald-700" },
  CREDIT_NOTE: { label: "Reversal", cls: "border-sky-200 bg-sky-50 text-sky-700" },
};
const Chip = ({ children }) => <span className="whitespace-nowrap border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700">{children}</span>;

const InvSupplierStatement = () => {
  const { id } = useParams();
  const company = useSelector(selectCurrentCompany);
  const [from, setFrom] = useState(ALL_TIME);
  const [to, setTo] = useState(todayISO());
  const [typeFilter, setTypeFilter] = useState("ALL");

  // the server works out the opening balance at `from` and the running balance. Cached per supplier + range,
  // so going back to a statement (or to a range already looked at) paints at once; the last range stays
  // on screen, marked refreshing, while a new one loads.
  const { data: statement = null, error: loadError, isPlaceholderData } = useQuery({
    queryKey: ["inv-supplier-statement", id, from, to],
    queryFn: () => inventoryApi.getSupplierStatement(id, { from: from === ALL_TIME ? undefined : from, to }),
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === id ? prev : undefined),
    staleTime: 0, // money owed: the cached copy paints, a fresh one always follows
  });
  const error = loadError ? apiError(loadError, "Could not load the statement") : "";
  useEffect(() => { if (error) toast.error(error); }, [error]);

  const statementData = useMemo(() => (statement
    ? { ...statement, transactions: (statement.transactions || []).map((t) => ({ ...t, shortDescription: t.description })) }
    : null), [statement]);
  const supplier = statement?.supplier;

  const print = () => {
    const ok = printTabularList({
      company,
      title: `Statement — ${supplier?.name || ""}`,
      kicker: "Supplier statement",
      orientation: "portrait",
      subtitle: `${from === ALL_TIME ? "All activity" : fmtDate(from)} – ${fmtDate(to)}${supplier?.kraPin ? ` · PIN ${supplier.kraPin}` : ""}`,
      summaryItems: [
        ["Opening balance", fmtAmt(statement.openingBalance)],
        ["Deliveries & charges", fmtAmt(statement.totalCharges)],
        ["Payments & reversals", fmtAmt(statement.totalPayments)],
        ["Closing balance", fmtAmt(statement.closingBalance)],
      ],
      columns: [
        { label: "Date", value: (t) => (t.opening ? "" : fmtDate(t.date)) },
        { label: "Type", value: (t) => (t.opening ? "" : t.kind) },
        { label: "Description", value: (t) => t.description },
        { label: "Charged", align: "right", value: (t) => (!t.opening && t.amount > 0 ? fmtAmt(t.amount) : "") },
        { label: "Paid / reversed", align: "right", value: (t) => (!t.opening && t.amount < 0 ? fmtAmt(-t.amount) : "") },
        { label: "Owed", align: "right", value: (t) => fmtAmt(t.balance) },
      ],
      rows: [{ opening: true, description: "Opening balance", balance: statement.openingBalance }, ...(statement.transactions || [])],
    });
    if (!ok) toast.error("Pop-up blocked — allow pop-ups for this site to print");
  };

  return (
    <InventoryShell>
      {!statementData ? (
        <div className="flex flex-1 items-center justify-center border border-slate-200 bg-white text-sm text-slate-600">{error || "Loading statement…"}</div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white">
          <ListToolbar>
            <span className="text-xs font-black uppercase tracking-wide text-slate-900">{supplier?.name}</span>
            <ListToolbar.Divider />
            <Chip>Opening: KES {fmtAmt(statement.openingBalance)}</Chip>
            <Chip>Closing: KES {fmtAmt(statement.closingBalance)}</Chip>
            <ListToolbar.Divider />
            <ListToolbar.Button variant="outline" icon={FaPrint} onClick={print}>Print / PDF</ListToolbar.Button>
          </ListToolbar>
          <div className="min-h-0 flex-1 overflow-auto">
            <StatementLedgerTab
              statementData={statementData}
              refreshing={isPlaceholderData}
              extraKpi={{ label: "Owed now", value: `KES ${fmtAmt(statement.currentBalance)}`, color: "text-white" }}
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

export default InvSupplierStatement;

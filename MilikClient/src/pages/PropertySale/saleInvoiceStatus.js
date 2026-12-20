// Buyer-invoice payment status labels/colours and the "what it bills" label (shared by list, panel and print).
export const INVOICE_STATUS = {
  paid:      { label: "Paid",      cls: "border-emerald-200 bg-emerald-50 text-emerald-700", tone: "success" },
  part_paid: { label: "Part paid", cls: "border-amber-200 bg-amber-50 text-amber-700",       tone: "warning" },
  unpaid:    { label: "Unpaid",    cls: "border-slate-200 bg-slate-50 text-slate-600",       tone: "info" },
  overdue:   { label: "Overdue",   cls: "border-rose-200 bg-rose-50 text-rose-700",          tone: "danger" },
  waived:    { label: "Waived",    cls: "border-slate-200 bg-slate-100 text-slate-500",      tone: "neutral" },
  void:      { label: "Void",      cls: "border-slate-300 bg-slate-100 text-slate-500 line-through", tone: "neutral" },
};

export const invoiceTypeLabel = (inv) =>
  inv.kind === "instalment" ? (inv.lines?.[0]?.label || `Instalment ${inv.scheduleItem?.installmentNumber || ""}`) : "Whole sale";

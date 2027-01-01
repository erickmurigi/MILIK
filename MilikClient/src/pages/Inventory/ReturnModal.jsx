// Take goods back against a receipt and refund the customer. Used from Sales History and the till.
// The refund per line mirrors the server (posPricing.refundForLine), so what is shown is what is booked.
import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { FaPlus, FaTimes, FaUndoAlt } from "react-icons/fa";
import { toast } from "react-toastify";
import Modal from "../../components/common/Modal";
import AppSelect from "../../components/common/AppSelect";
import CurrencyInput from "../../components/common/CurrencyInput";
import MilikLoader from "../../components/common/MilikLoader";
import { selectCurrentCompany } from "../../redux/selectors";
import { inventoryApi, normalizeList, approvalNeeded } from "../../services/inventoryApi";
import useManagerApproval from "../../components/pos/useManagerApproval";
import { refundForLine } from "./posPricing";
import { Field, Section, inputClass, tableInputClass, footerBtn, footerPrimary } from "./invUi";
import { apiError, activeBusinessId, fmtAmt, fmtQty, payLabel, fmtDateShort, fmtTime } from "./invHelpers";
import { usePaymentMethods } from "./invStockPickers";
import SerialsBox from "./SerialsBox";
import TextArea from "../../components/common/TextArea";

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const th = "px-2 py-1 text-[10px] font-black uppercase tracking-wide text-slate-600";
const td = "px-2 py-1 border-t border-slate-100";

// what this sale took by each method, as the default way to give it back
const defaultRefunds = (sale, amount) => {
  const methods = [...new Set((sale.payments || []).filter((p) => p.amount > 0).map((p) => p.method))];
  return [{ method: methods.length === 1 ? methods[0] : "cash", amount: amount > 0 ? String(amount) : "", ref: "" }];
};

// cashierToken: the till's PIN cashier (optional). Without the refund right, a manager's PIN approves it here.
const ReturnModal = ({ saleId, sessionId: preferredSession, cashierToken, onClose, onDone }) => {
  const business = activeBusinessId(useSelector(selectCurrentCompany));
  const { requestApproval, approvalModal } = useManagerApproval();
  const { data: sale, isLoading } = useQuery({
    queryKey: ["pos-sale", saleId],
    queryFn: () => inventoryApi.getSale(saleId),
    staleTime: 0,
  });
  const methods = usePaymentMethods();
  const { data: openTills = [] } = useQuery({
    queryKey: ["pos-open-sessions", business],
    queryFn: async () => normalizeList(await inventoryApi.listSessions({ status: "open", limit: 100 }), "data"),
    staleTime: 30_000,
  });

  const [qty, setQty] = useState({});          // saleLineId -> string
  const [damaged, setDamaged] = useState({});  // saleLineId -> true when not going back on the shelf
  const [picked, setPicked] = useState({});    // serial-tracked lines: saleLineId -> the serials coming back
  const [refunds, setRefunds] = useState(null); // null until the user touches them → follow the total
  const [till, setTill] = useState(preferredSession || "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const lines = useMemo(() => (sale?.lines || []).map((l) => {
    const left = r2(Number(l.qty) - Number(l.qtyReturned || 0));
    // serial-tracked: tick which units come back; the quantity is the number ticked
    const back = new Set(l.serialsReturned || []);
    const unitsLeft = l.serials?.length ? l.serials.filter((s) => !back.has(s)) : null;
    // dual-SIM phones: IMEI 1 → IMEI 2, so the customer's phone is found by either number
    const seconds = l.serials2?.length ? Object.fromEntries(l.serials.map((s, i) => [s, l.serials2[i] || ""]).filter(([, b]) => b)) : null;
    const q = unitsLeft ? Math.min((picked[l._id] || []).length, left) : Math.min(Math.max(Number(qty[l._id] || 0), 0), left);
    return { ...l, left, unitsLeft, seconds, q, refund: q > 0 ? refundForLine(l, q) : null };
  }), [sale, qty, picked]);
  const total = r2(lines.reduce((s, l) => s + (l.refund?.lineTotal || 0), 0));
  const payLines = refunds ?? (sale ? defaultRefunds(sale, total) : []);
  const paid = r2(payLines.reduce((s, p) => s + Number(p.amount || 0), 0));
  const needsTill = payLines.some((p) => p.method === "cash" && Number(p.amount) > 0);
  const tillOptions = useMemo(() => openTills.map((s) => ({
    value: s._id, label: `${s.till?.name || "Till"} · ${s.location?.name || ""} · ${s.sessionNumber}`,
  })), [openTills]);
  const chosenTill = till || (tillOptions.length === 1 ? tillOptions[0].value : "");
  const methodOptions = useMemo(() => {
    const opts = methods.map((m) => ({ value: m.code, label: m.name }));
    return opts.length ? opts : ["cash", "mpesa", "card", "credit"].map((m) => ({ value: m, label: payLabel(m) }));
  }, [methods]);

  const setPay = (i, k, v) => setRefunds(payLines.map((p, j) => (j === i ? { ...p, [k]: v } : p)));
  const returnAll = () => {
    setQty(Object.fromEntries(lines.map((l) => [l._id, String(l.left)])));
    setPicked(Object.fromEntries(lines.filter((l) => l.unitsLeft).map((l) => [l._id, l.unitsLeft])));
  };

  const submit = async () => {
    const chosen = lines.filter((l) => l.q > 0);
    if (!chosen.length) { toast.error("Enter how many of each item are coming back"); return; }
    if (!reason.trim()) { toast.error("Give a reason for the return"); return; }
    if (Math.abs(paid - total) > 0.009) { toast.error(`Refund KES ${fmtAmt(total)} in total`); return; }
    if (needsTill && !chosenTill) { toast.error("Choose the open till the cash comes out of"); return; }
    setBusy(true);
    try {
      const body = {
        sale: sale._id,
        lines: chosen.map((l) => ({ saleLine: l._id, qty: l.q, restock: !damaged[l._id], ...(l.unitsLeft ? { serials: picked[l._id] || [] } : {}) })),
        refunds: payLines.filter((p) => Number(p.amount) > 0).map((p) => ({ method: p.method, amount: Number(p.amount), ref: p.ref })),
        session: chosenTill || undefined,
        reason: reason.trim(),
        cashierToken: cashierToken || undefined,
      };
      let ret;
      try {
        ret = await inventoryApi.createReturn(body);
      } catch (err) {
        const action = approvalNeeded(err);
        if (!action) throw err;
        const approvalToken = await requestApproval(action, `Refund KES ${fmtAmt(total)} on ${sale.receiptNumber}`);
        if (!approvalToken) { setBusy(false); return; }
        ret = await inventoryApi.createReturn({ ...body, approvalToken });
      }
      toast.success(`${ret?.returnNumber || "Return"} saved — refunded KES ${fmtAmt(total)}`);
      onDone?.(ret);
    } catch (err) {
      toast.error(apiError(err, "Could not save the return"));
      setBusy(false);
    }
  };

  return (
    <>
    <Modal
      title={`Return items${sale ? ` · ${sale.receiptNumber}` : ""}`}
      icon={<FaUndoAlt size={12} />}
      onClose={onClose}
      size="lg"
      footer={(
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          <button type="button" onClick={submit} disabled={busy || !sale || total <= 0} className={footerPrimary}>
            <FaUndoAlt size={10} /> {busy ? "Saving…" : `Refund KES ${fmtAmt(total)}`}
          </button>
        </>
      )}
    >
      {isLoading || !sale ? (
        <div className="py-10 text-center"><MilikLoader size="md" /></div>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center gap-3 text-xs text-slate-600">
            <span>{fmtDateShort(sale.createdAt)} {fmtTime(sale.createdAt)}</span>
            <span>· {sale.customerName || "Walk-in"}{sale.customerPhone ? ` · ${sale.customerPhone}` : ""}</span>
            <span>· Paid {(sale.payments || []).map((p) => `${payLabel(p.method)} ${fmtAmt(p.amount)}`).join(" + ")}</span>
            {sale.returnedTotal > 0 && <span className="font-semibold text-amber-700">· Already refunded {fmtAmt(sale.returnedTotal)}</span>}
          </div>

          <Section title="Items coming back" right={<button type="button" onClick={returnAll} className="text-[11px] font-bold text-[#0B3B2E] hover:underline">Return everything</button>} bodyClass="p-0">
            <table className="w-full table-fixed text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className={`${th} text-left`}>Item</th>
                  <th className={`${th} w-16 text-right`}>Sold</th>
                  <th className={`${th} w-20 text-right`}>Can return</th>
                  <th className={`${th} w-24 text-right`}>Return</th>
                  <th className={`${th} w-28 text-center`}>Back on shelf</th>
                  <th className={`${th} w-28 text-right`}>Refund</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <React.Fragment key={l._id}>
                  <tr className={l.left <= 0 ? "text-slate-400" : ""}>
                    <td className={`${td} truncate`} title={l.productName}>
                      <span className="font-semibold text-slate-900">{l.productName}</span>
                      {l.sku && <span className="ml-1.5 text-slate-500">· {l.sku}</span>}
                    </td>
                    <td className={`${td} text-right tabular-nums`}>{fmtQty(l.qty)}</td>
                    <td className={`${td} text-right tabular-nums`}>{l.left > 0 ? fmtQty(l.left) : "Returned"}</td>
                    <td className={`${td} text-right`}>
                      <input
                        type="number" min="0" max={l.left} step="any" disabled={l.left <= 0}
                        readOnly={!!l.unitsLeft} title={l.unitsLeft ? "Tick the units coming back below" : undefined}
                        value={l.unitsLeft ? (l.q || "") : qty[l._id] ?? ""} placeholder="0"
                        onChange={(e) => setQty((p) => ({ ...p, [l._id]: e.target.value }))}
                        className={`${tableInputClass} text-right`}
                      />
                    </td>
                    <td className={`${td} text-center`}>
                      <label className="inline-flex items-center gap-1 text-[11px]" title="Untick for damaged goods that can't be sold again">
                        <input type="checkbox" disabled={l.left <= 0} checked={!damaged[l._id]} onChange={(e) => setDamaged((p) => ({ ...p, [l._id]: !e.target.checked }))} />
                        {damaged[l._id] ? "Damaged" : "Yes"}
                      </label>
                    </td>
                    <td className={`${td} text-right font-bold tabular-nums text-slate-900`}>{l.refund ? fmtAmt(l.refund.lineTotal) : ""}</td>
                  </tr>
                  {l.unitsLeft && l.left > 0 && (
                    <tr>
                      <td colSpan={6} className="bg-slate-50/60 px-2 pb-1.5 pt-0.5">
                        <SerialsBox mode="pick" value={picked[l._id] || []} options={l.unitsLeft} seconds={l.seconds} label="Units coming back"
                          onChange={(v) => setPicked((p) => ({ ...p, [l._id]: v }))} />
                      </td>
                    </tr>
                  )}
                  </React.Fragment>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50">
                  <td className={`${td} font-black uppercase`} colSpan={5}>Refund total</td>
                  <td className={`${td} text-right font-black tabular-nums`}>{fmtAmt(total)}</td>
                </tr>
              </tfoot>
            </table>
          </Section>

          <Section title="Refund" right={<button type="button" onClick={() => setRefunds([...payLines, { method: "cash", amount: "", ref: "" }])} className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0B3B2E] hover:underline"><FaPlus size={9} /> Split</button>}>
            <div className="space-y-1.5">
              {payLines.map((p, i) => (
                <div key={i} className="flex items-center gap-2">
                  <div className="w-40"><AppSelect value={p.method} onChange={(v) => setPay(i, "method", v ?? "cash")} options={methodOptions} size="sm" /></div>
                  <CurrencyInput className="w-40" value={p.amount} onChange={(e) => setPay(i, "amount", e.target.value)} />
                  {p.method !== "cash" && p.method !== "credit" && (
                    <input value={p.ref} onChange={(e) => setPay(i, "ref", e.target.value.toUpperCase())} placeholder="Refund reference" className={`${inputClass} w-44 uppercase`} />
                  )}
                  {p.method === "credit" && <span className="text-[11px] text-slate-500">Taken off the customer's account</span>}
                  {payLines.length > 1 && (
                    <button type="button" onClick={() => setRefunds(payLines.filter((_, j) => j !== i))} className="p-1 text-red-600 hover:bg-red-50"><FaTimes size={10} /></button>
                  )}
                </div>
              ))}
              {Math.abs(paid - total) > 0.009 && total > 0 && (
                <p className={`text-[11px] font-bold ${paid < total ? "text-amber-700" : "text-red-600"}`}>
                  {paid < total ? `KES ${fmtAmt(total - paid)} still to refund` : `KES ${fmtAmt(paid - total)} more than the refund`}
                </p>
              )}
            </div>
            {needsTill && (
              <Field label="Cash comes out of" className="mt-2" required>
                <AppSelect value={chosenTill} onChange={(v) => setTill(v ?? "")} options={tillOptions} placeholder={tillOptions.length ? "Choose the open till" : "No till is open — open one first"} size="sm" />
              </Field>
            )}
          </Section>

          <Field label="Reason" required>
            <TextArea maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Wrong size, expired, customer changed mind" />
          </Field>
        </div>
      )}
    </Modal>
    {approvalModal}
    </>
  );
};

export default ReturnModal;

// Till: find the receipt being brought back — this shift's latest sales, or search by receipt no. / phone / name.
export const FindSaleModal = ({ sessionId, onPick, onClose }) => {
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const { data, isFetching, error } = useQuery({
    queryKey: ["pos-find-sale", sessionId, term],
    queryFn: async () => normalizeList(await inventoryApi.listSales(term
      ? { search: term, status: "completed", limit: 15 }
      : { session: sessionId, status: "completed", limit: 15 }), "data"),
    staleTime: 0,
  });
  const rows = data || [];
  const denied = error?.response?.status === 403;
  return (
    <Modal title="Return items — find the receipt" icon={<FaUndoAlt size={12} />} onClose={onClose} size="md">
      <form onSubmit={(e) => { e.preventDefault(); setTerm(q.trim()); }} className="mb-2 flex gap-2">
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Scan or type receipt no., phone or name" className={`${inputClass} flex-1`} />
        <button type="submit" className={footerPrimary}>Find</button>
      </form>
      <p className="mb-1 text-[10px] font-black uppercase tracking-wide text-slate-500">{term ? `Matches for "${term}"` : "This shift's latest sales"}</p>
      <div className="max-h-80 overflow-y-auto border border-slate-200">
        {isFetching && !rows.length ? (
          <div className="py-8 text-center"><MilikLoader size="sm" /></div>
        ) : denied ? (
          <p className="px-3 py-6 text-center text-xs text-slate-500">You don't have access to look up past sales. Ask a manager.</p>
        ) : !rows.length ? (
          <p className="px-3 py-6 text-center text-xs text-slate-500">{term ? "No completed sale matches." : "No sales yet on this shift — search for the receipt."}</p>
        ) : rows.map((s) => {
          const left = (s.lines || []).some((l) => Number(l.qtyReturned || 0) < Number(l.qty) - 1e-9);
          return (
            <button key={s._id} type="button" disabled={!left} onClick={() => onPick(s._id)}
              className="flex w-full items-center gap-2 border-b border-slate-100 px-3 py-1.5 text-left text-xs hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50">
              <span className="font-bold text-slate-900">{s.receiptNumber}</span>
              <span className="truncate text-slate-500">· {fmtDateShort(s.createdAt)} {fmtTime(s.createdAt)} · {s.customerName || "Walk-in"}{s.customerPhone ? ` · ${s.customerPhone}` : ""} · {s.lines?.length || 0} item(s)</span>
              <span className="ml-auto shrink-0 font-bold tabular-nums text-slate-900">{left ? fmtAmt(s.grandTotal) : "All returned"}</span>
            </button>
          );
        })}
      </div>
    </Modal>
  );
};

// Receive goods against a purchase order — full page (/inventory/purchase-orders/:id/receive).
// What arrived (part deliveries allowed), at what cost, batch / expiry and serial numbers where the product
// needs them, and the extra costs of getting it here. The side panel shows what it adds to stock and who
// is owed what before anything is posted.
import React, { useCallback, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { FaCheck } from "react-icons/fa";
import { toast } from "react-toastify";
import InventoryShell from "./InventoryShell";
import FormPage from "../../components/common/FormPage";
import CurrencyInput from "../../components/common/CurrencyInput";
import DraftNotice from "../../components/common/DraftNotice";
import useDraftState from "../../hooks/useDraftState";
import { inventoryApi } from "../../services/inventoryApi";
import { Section, Field, inputClass, tableInputClass, footerBtn, footerPrimary } from "./invUi";
import { apiError, fmtAmt, fmtQty, poLineMoney, spreadAmount } from "./invHelpers";
import { useSerialProductIds, usePosSettings } from "./invStockPickers";
import SerialsBox from "./SerialsBox";
import { ExtraCostsEditor } from "./ExtraCosts";
import { useExtraCostsState, filledRows, costVat } from "./extraCostsState";

const LIST = "/inventory/purchase-orders";
const RECEIVABLE = ["draft", "sent", "partially_received"];

const Row = ({ label, children, strong }) => (
  <div className="flex items-baseline justify-between gap-2 py-0.5 text-xs">
    <span className="text-slate-600">{label}</span>
    <span className={`text-right tabular-nums ${strong ? "font-black text-slate-900" : "font-semibold text-slate-800"}`}>{children}</span>
  </div>
);
const ReadOnly = ({ children }) => (
  <div className="flex h-7 items-center truncate border border-slate-200 bg-slate-50 px-2.5 text-sm text-slate-800">{children}</div>
);

const linesOf = (po) => (po.lines || []).map((l) => {
  const pending = Math.max(0, Number(l.qtyOrdered || 0) - Number(l.qtyReceived || 0));
  return {
    lineId: l._id, name: l.product?.name || "-", sku: l.product?.sku || "", unit: l.product?.unitOfMeasure || "",
    ordered: Number(l.qtyOrdered || 0), got: Number(l.qtyReceived || 0), pending, now: String(pending),
    unitCost: String(l.unitCost ?? ""), vatRate: Number(l.vatRate) || 0,
    batched: l.product?.trackBatches === true, batchNumber: "", expiryDate: "",
    pid: String(l.product?._id || l.product || ""), serials: [],
    sellingPrice: Number(l.product?.sellingPrice || 0), productVat: Number(l.product?.vatRate || 0),
  };
});

/** A saved draft ({ grnRef, lines: { lineId: { now, serials } } }) laid over the order's open lines. */
const withDraft = (lines, d) => (d?.lines ? lines.map((l) => {
  const s = d.lines[l.lineId];
  return s ? { ...l, now: String(Math.min(Math.max(0, Number(s.now) || 0), l.pending)), serials: Array.isArray(s.serials) ? s.serials : [] } : l;
}) : lines);

const ReceiveForm = ({ po }) => {
  const navigate = useNavigate();
  const serialIds = useSerialProductIds();
  // the quantities and the serials scanned so far survive a refresh or a closed tab, until the delivery is
  // received or cancelled (a 200-phone delivery is never scanned twice)
  const [saved, setSaved, draft] = useDraftState(`inv-po-receive:${po._id}`, null);
  const [lines, setLinesState] = useState(() => withDraft(linesOf(po), saved));
  const [grnRef, setGrnRefState] = useState(() => saved?.grnRef || "");
  const [saving, setSaving] = useState(false);
  const [issues, setIssues] = useState({}); // lineId → units marked red by the serial check
  const extra = useExtraCostsState();
  const isSerial = (l) => serialIds.has(l.pid);
  const remember = (nextLines, nextGrn) => setSaved({ grnRef: nextGrn, lines: Object.fromEntries(nextLines.map((l) => [l.lineId, { now: l.now, serials: l.serials }])) });
  const setLines = (next) => { setLinesState(next); remember(next, grnRef); };
  const setGrnRef = (v) => { setGrnRefState(v); remember(lines, v); };
  const setLine = (i, k, v) => setLines(lines.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const setAllNow = (full) => setLines(lines.map((x) => ({ ...x, now: full ? String(x.pending) : "0", serials: full ? x.serials : [] })));
  const onIssues = useCallback((lineId, n) => setIssues((p) => (p[lineId] === n ? p : { ...p, [lineId]: n })), []);
  const resetAll = () => { draft.discard(); setLinesState(linesOf(po)); setGrnRefState(""); setIssues({}); extra.reset(); };

  // prices are typed the way the order is (excl. / incl. VAT); the stock cost is the part without VAT
  const vatMode = po.vatMode || "none";
  const withVat = vatMode !== "none";
  const moneyOf = (l) => poLineMoney(l.now || 0, l.unitCost || 0, l.vatRate, vatMode);
  const goods = lines.reduce((s, l) => { const m = moneyOf(l); return { net: s.net + m.net, vat: s.vat + m.vat, gross: s.gross + m.gross }; }, { net: 0, vat: 0, gross: 0 });
  const arrivingLines = lines.filter((l) => Number(l.now || 0) > 0);
  const units = arrivingLines.reduce((s, l) => s + Number(l.now), 0);
  // transport, clearing, duty… spread over what arrives now
  const arriving = useMemo(() => lines.filter((l) => Number(l.now || 0) > 0)
    .map((l) => ({ key: l.lineId, name: l.name, qty: Number(l.now), unitCost: poLineMoney(l.now, l.unitCost || 0, l.vatRate, vatMode).net / Number(l.now) })), [lines, vatMode]);
  const costs = filledRows(extra.rows);
  const extraNet = costs.reduce((s, c) => s + Number(c.amount || 0), 0);
  const extraVat = costs.reduce((s, c) => s + costVat(c), 0);
  const owedSupplier = goods.gross + costs.filter((c) => c.payTo === "supplier").reduce((s, c) => s + Number(c.amount || 0) + costVat(c), 0);
  const owedOthers = costs.filter((c) => c.payTo === "other").reduce((s, c) => s + Number(c.amount || 0) + costVat(c), 0);
  const paidNow = costs.filter((c) => c.payTo === "paid").reduce((s, c) => s + Number(c.amount || 0) + costVat(c), 0);
  // margin alert: what each arriving unit now costs (goods + its share of the extra costs) against its selling price
  const posSettings = usePosSettings();
  const inclVat = posSettings?.pricesIncludeVat !== false;
  const target = Number(posSettings?.minMarginPercent ?? 10);
  const marginWarnings = useMemo(() => {
    const shares = filledRows(extra.rows).reduce((acc, c) => spreadAmount(arriving, Number(c.amount || 0), c.spreadBy).map((x, i) => acc[i] + x), arriving.map(() => 0));
    return arriving.flatMap((a, i) => {
      const l = lines.find((x) => x.lineId === a.key);
      if (!l || !(l.sellingPrice > 0)) return [];
      const unit = a.unitCost + shares[i] / a.qty;
      const net = inclVat ? l.sellingPrice / (1 + l.productVat / 100) : l.sellingPrice;
      if (!(unit > 0)) return [];
      const margin = ((net - unit) / net) * 100;
      return margin < 0 || (target > 0 && margin < target) ? [{ key: a.key, name: a.name, unit, price: l.sellingPrice, margin }] : [];
    });
  }, [arriving, extra.rows, lines, inclVat, target]);
  const batchedAny = lines.some((l) => l.batched);
  const cols = 7 + (batchedAny ? 2 : 0);

  const save = async () => {
    if (saving) return;
    const bad = lines.find((l) => Number(l.now || 0) < 0 || Number(l.now || 0) > l.pending);
    if (bad) { toast.error(`${bad.name}: receive between 0 and ${fmtQty(bad.pending)}`); return; }
    if (lines.some((l) => Number(l.unitCost || 0) < 0)) { toast.error("Unit cost cannot be negative"); return; }
    if (!arrivingLines.length) { toast.error("Enter a quantity for at least one line"); return; }
    const noBatch = lines.find((l) => l.batched && Number(l.now || 0) > 0 && !l.batchNumber.trim());
    if (noBatch) { toast.error(`${noBatch.name}: enter the batch number`); return; }
    const offCount = lines.find((l) => isSerial(l) && Number(l.now || 0) > 0 && l.serials.length !== Number(l.now || 0));
    if (offCount) { toast.error(`${offCount.name}: ${fmtQty(offCount.now || 0)} received, ${offCount.serials.length} serial number(s) entered`); return; }
    const red = lines.find((l) => isSerial(l) && Number(l.now || 0) > 0 && issues[l.lineId] > 0);
    if (red) { toast.error(`${red.name}: fix the serial numbers marked in red first`); return; }
    const { costs: extraCosts, error: costError } = extra.body();
    if (costError) { toast.error(costError); return; }
    setSaving(true);
    try {
      await inventoryApi.receiveGoods(po._id, {
        grnRef: grnRef.trim(),
        ...(extraCosts.length ? { extraCosts } : {}),
        lines: lines.map((l) => ({
          lineId: l.lineId, qtyReceived: Number(l.now || 0), unitCost: Number(l.unitCost || 0),
          ...(l.batched ? { batchNumber: l.batchNumber.trim(), expiryDate: l.expiryDate || undefined } : {}),
          ...(isSerial(l) ? { serials: Number(l.now || 0) > 0 ? l.serials : [] } : {}),
        })),
      });
      draft.clear();
      toast.success(`${po.poNumber}: goods received and stock updated`);
      navigate(LIST, { replace: true });
    } catch (err) {
      toast.error(apiError(err, "Could not receive the goods"));
      setSaving(false);
    }
  };

  const side = (
    <>
      <Section title="Delivery">
        <Row label="Order" strong>{po.poNumber}</Row>
        <Row label="Supplier">{po.supplier?.name || "-"}</Row>
        <Row label="Into">{po.location?.name || "-"}</Row>
        <div className="my-1 border-t border-slate-200" />
        <Row label="Items arriving">{arrivingLines.length} of {lines.length}</Row>
        <Row label="Units">{fmtQty(units)}</Row>
      </Section>
      <Section title="Money">
        <Row label={withVat ? "Goods before VAT" : "Goods"}>KES {fmtAmt(goods.net)}</Row>
        {extraNet > 0 && <Row label="Extra costs">KES {fmtAmt(extraNet)}</Row>}
        <Row label="Added to stock" strong>KES {fmtAmt(goods.net + extraNet)}</Row>
        {(goods.vat + extraVat) > 0 && <Row label="VAT you can claim">KES {fmtAmt(goods.vat + extraVat)}</Row>}
        <div className="my-1 border-t border-slate-200" />
        <Row label={`Owed to ${po.supplier?.name || "supplier"}`} strong>KES {fmtAmt(owedSupplier)}</Row>
        {owedOthers > 0 && <Row label="Owed to others">KES {fmtAmt(owedOthers)}</Row>}
        {paidNow > 0 && <Row label="Paid now">KES {fmtAmt(paidNow)}</Row>}
      </Section>
      {marginWarnings.length > 0 && (
        <Section title={`Margin alert · ${marginWarnings.length}`}>
          {marginWarnings.map((w) => (
            <div key={w.key} className="flex items-baseline justify-between gap-2 py-0.5 text-xs" title={`Costs KES ${fmtAmt(w.unit)} a unit with extra costs; sells at KES ${fmtAmt(w.price)}`}>
              <span className="truncate text-slate-700">{w.name}</span>
              <span className={`shrink-0 font-bold tabular-nums ${w.margin < 0 ? "text-red-600" : "text-amber-700"}`}>{w.margin < 0 ? "Below cost" : `${w.margin.toFixed(1)}%`}</span>
            </div>
          ))}
          <p className="mt-1 text-[10px] text-slate-500">At this cost these sell {target > 0 ? `under your ${target}% target margin` : "below cost"}. Check their selling prices after receiving.</p>
        </Section>
      )}
      <p className="border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
        Stock goes in at its cost without VAT and blends into each product&apos;s average cost. Anything not received now stays pending on the order.
      </p>
    </>
  );

  return (
    <FormPage
      formId="inv-receive-form"
      onSubmit={(e) => e.preventDefault()} // Enter in a box never posts the delivery
      side={side}
      footerLeft={`Receiving against ${po.poNumber} · ${po.supplier?.name || ""}`}
      footer={
        <>
          <button type="button" onClick={() => { draft.clear(); navigate(LIST, { replace: true }); }} className={footerBtn} disabled={saving}>Cancel</button>
          <button type="button" onClick={resetAll} className={footerBtn} disabled={saving}>Reset</button>
          <button type="button" onClick={save} disabled={saving} className={footerPrimary}><FaCheck size={10} /> {saving ? "Posting…" : `Receive · KES ${fmtAmt(goods.gross + extraNet)}`}</button>
        </>
      }
    >
      <DraftNotice draft={{ ...draft, discard: resetAll }} />
      <Section title="Delivery">
        <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
          <Field label="Supplier"><ReadOnly>{po.supplier?.name || "-"}</ReadOnly></Field>
          <Field label="Into"><ReadOnly>{po.location?.name || "-"}</ReadOnly></Field>
          <Field label="Delivery note / GRN" className="col-span-2">
            <input className={inputClass} value={grnRef} onChange={(e) => setGrnRef(e.target.value)} placeholder="Optional, e.g. DN-00123" maxLength={60} />
          </Field>
        </div>
      </Section>

      <Section
        title="Items"
        bodyClass="p-0"
        right={
          <span className="flex items-center gap-3">
            <button type="button" onClick={() => setAllNow(true)} className="text-[11px] font-bold text-[#0B3B2E] hover:underline">Receive everything pending</button>
            <button type="button" onClick={() => setAllNow(false)} className="text-[11px] font-bold text-slate-600 hover:underline">Clear quantities</button>
          </span>
        }
      >
        <table className="w-full table-fixed text-xs">
          <thead className="bg-slate-50 text-[10px] font-black uppercase tracking-wide text-slate-600">
            <tr>
              <th className="px-2 py-1.5 text-left">Product</th>
              <th className="w-20 px-2 py-1.5 text-right">Ordered</th>
              <th className="w-20 px-2 py-1.5 text-right">Received</th>
              <th className="w-20 px-2 py-1.5 text-right">Pending</th>
              <th className="w-28 px-2 py-1.5 text-right">Receive now</th>
              <th className="w-32 px-2 py-1.5 text-right">{vatMode === "inclusive" ? "Unit cost incl. VAT" : withVat ? "Unit cost excl. VAT" : "Unit cost"}</th>
              <th className="w-28 px-2 py-1.5 text-right">{withVat ? "Value incl. VAT" : "Value"}</th>
              {batchedAny && <th className="w-32 px-2 py-1.5 text-left">Batch no.</th>}
              {batchedAny && <th className="w-32 px-2 py-1.5 text-left">Expiry</th>}
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <React.Fragment key={l.lineId}>
                <tr className="border-t border-slate-100">
                  <td className="truncate px-2 py-1" title={l.sku}><span className="font-semibold text-slate-900">{l.name}</span>{l.sku && <span className="ml-1.5 text-slate-500">· {l.sku}</span>}</td>
                  <td className="px-2 py-1 text-right tabular-nums text-slate-700">{fmtQty(l.ordered)}</td>
                  <td className="px-2 py-1 text-right tabular-nums text-slate-700">{fmtQty(l.got)}</td>
                  <td className="px-2 py-1 text-right font-bold tabular-nums text-slate-900">{fmtQty(l.pending)}</td>
                  <td className="px-2 py-1">
                    <div className="flex items-center gap-1">
                      <input type="number" min="0" max={l.pending} step="any" disabled={!l.pending} className={`${tableInputClass} text-right tabular-nums`} value={l.now} onChange={(e) => setLine(i, "now", e.target.value)} />
                      {l.unit && <span className="shrink-0 text-[10px] text-slate-500">{l.unit}</span>}
                    </div>
                  </td>
                  <td className="px-2 py-1">
                    <CurrencyInput prefix={null} value={l.unitCost} disabled={!l.pending} onChange={(e) => setLine(i, "unitCost", e.target.value)} inputClassName={`${tableInputClass} text-right tabular-nums`} />
                  </td>
                  <td className="px-2 py-1 text-right font-semibold tabular-nums text-slate-900" title={withVat ? (l.vatRate ? `VAT ${l.vatRate}%: KES ${fmtAmt(moneyOf(l).vat)}` : "No VAT on this item") : undefined}>{fmtAmt(moneyOf(l).gross)}</td>
                  {batchedAny && (
                    <td className="px-2 py-1">
                      {l.batched && <input className={tableInputClass} value={l.batchNumber} disabled={!l.pending} placeholder="Required" onChange={(e) => setLine(i, "batchNumber", e.target.value)} />}
                    </td>
                  )}
                  {batchedAny && (
                    <td className="px-2 py-1">
                      {l.batched && <input type="date" className={tableInputClass} value={l.expiryDate} disabled={!l.pending} onChange={(e) => setLine(i, "expiryDate", e.target.value)} />}
                    </td>
                  )}
                </tr>
                {isSerial(l) && l.pending > 0 && Number(l.now || 0) > 0 && (
                  <tr className="bg-slate-50/60">
                    <td colSpan={cols} className="px-2 pb-1.5 pt-0.5">
                      <SerialsBox mode="enter" incoming product={l.pid} value={l.serials} onChange={(v) => setLine(i, "serials", v)} need={Number(l.now || 0)} label={`Serial numbers · ${l.name}`}
                        onIssues={(n) => onIssues(l.lineId, n)} />
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </Section>

      <ExtraCostsEditor rows={extra.rows} onChange={extra.setRows} lines={arriving} supplierName={po.supplier?.name} />
    </FormPage>
  );
};

const InvReceiveGoods = () => {
  const { id } = useParams();
  const { data: po, isLoading, error } = useQuery({
    queryKey: ["inv-po", id],
    queryFn: () => inventoryApi.getPurchaseOrder(id),
    staleTime: 0,
  });
  const notOpen = po && !RECEIVABLE.includes(po.status);
  return (
    <InventoryShell>
      {isLoading || error || notOpen || !po ? (
        <div className="flex flex-1 items-center justify-center border border-slate-200 bg-white text-sm text-slate-600">
          {error ? apiError(error, "Could not load the purchase order")
            : notOpen ? `${po.poNumber} is ${po.status === "received" ? "fully received" : "cancelled"}: nothing left to receive.`
            : "Loading…"}
        </div>
      ) : (
        <ReceiveForm key={po._id} po={po} />
      )}
    </InventoryShell>
  );
};

export default InvReceiveGoods;

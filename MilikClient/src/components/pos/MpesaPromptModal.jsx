import React, { useCallback, useEffect, useRef, useState } from "react";
import { FaCheck, FaMobileAlt, FaRedoAlt, FaTimes } from "react-icons/fa";
import { inventoryApi } from "../../services/inventoryApi";
import { normalizePhone } from "./posPinUtils";

/*
  M-Pesa prompt (STK push) from the till.
  The cashier sends a PIN prompt to the customer's phone, this window waits for the answer, and
  hands back the paid request: the sale then sends { method: "mpesa", stkRequest: id } and the server
  takes the amount and M-Pesa code from the request itself (never from the screen).
  "Already paid" lists money that came in on a prompt but never reached a sale (closed window,
  dropped network) so it can still be used.
*/
const POLL_MS = 3000;
const GIVE_UP_MS = 120_000;
const kes = (n) => `KES ${Number(n || 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const errText = (err, fallback) => err?.response?.data?.message || err?.message || fallback;

const MpesaPromptModal = ({ open, onClose, onPaid, session, location, defaultPhone = "", defaultAmount = 0, cashierToken, usedIds = [] }) => {
  const [tab, setTab] = useState("send");            // send | unclaimed
  const [phone, setPhone] = useState("");
  const [amount, setAmount] = useState("");
  const [request, setRequest] = useState(null);      // the prompt being waited on
  const [sending, setSending] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);
  const [unclaimed, setUnclaimed] = useState(null);
  const [loadingUnclaimed, setLoadingUnclaimed] = useState(false);
  const timer = useRef(null);
  const startedAt = useRef(0);
  const alive = useRef(true);

  const stopPolling = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; stopPolling(); };
  }, []);

  useEffect(() => {
    if (!open) { stopPolling(); return; }
    setTab("send");
    setPhone(defaultPhone || "");
    setAmount(defaultAmount > 0 ? String(Math.floor(defaultAmount)) : "");
    setRequest(null);
    setGaveUp(false);
    setUnclaimed(null);
    // fields are filled once per opening; later changes to the defaults must not overwrite typing
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const poll = useCallback((id) => {
    stopPolling();
    timer.current = setTimeout(async () => {
      if (!alive.current) return;
      try {
        const r = await inventoryApi.getMpesaPrompt(id, { cashierToken });
        if (!alive.current) return;
        setRequest(r);
        if (r?.status === "pending") {
          if (Date.now() - startedAt.current >= GIVE_UP_MS) setGaveUp(true);
          else poll(id);
        }
      } catch {
        if (alive.current && Date.now() - startedAt.current < GIVE_UP_MS) poll(id);
        else if (alive.current) setGaveUp(true);
      }
    }, POLL_MS);
  }, [cashierToken]);

  const send = async () => {
    const amt = Number(amount);
    if (!normalizePhone(phone)) return setRequest({ status: "error", message: "Enter the customer's M-Pesa number, e.g. 0712345678" });
    if (!Number.isInteger(amt) || amt < 1) return setRequest({ status: "error", message: "M-Pesa takes whole shillings — enter an amount without cents" });
    setSending(true);
    try {
      const r = await inventoryApi.sendMpesaPrompt({ session, phone, amount: amt, cashierToken });
      startedAt.current = Date.now();
      setGaveUp(false);
      setRequest(r);
      if (r?.status === "pending") poll(r._id);
    } catch (err) {
      // a prompt already out from this till: follow that one instead of sending a second
      const existing = err?.response?.status === 409 ? err?.response?.data?.data : null;
      if (existing?._id) {
        startedAt.current = Date.now();
        setRequest({ ...existing, note: errText(err, "") });
        if (existing.status === "pending") poll(existing._id);
      } else setRequest({ status: "error", message: errText(err, "Could not send the M-Pesa prompt") });
    } finally {
      setSending(false);
    }
  };

  const checkAgain = () => {
    if (!request?._id) return;
    startedAt.current = Date.now();
    setGaveUp(false);
    poll(request._id);
  };

  const loadUnclaimed = useCallback(async () => {
    setLoadingUnclaimed(true);
    try {
      const rows = await inventoryApi.listUnclaimedMpesa({ location }, { cashierToken });
      setUnclaimed(Array.isArray(rows) ? rows : []);
    } catch (err) {
      setUnclaimed([]);
      setRequest({ status: "error", message: errText(err, "Could not load M-Pesa payments") });
    } finally {
      setLoadingUnclaimed(false);
    }
  }, [location, cashierToken]);

  useEffect(() => { if (open && tab === "unclaimed" && unclaimed === null) loadUnclaimed(); }, [open, tab, unclaimed, loadUnclaimed]);

  const close = () => { stopPolling(); onClose(); };
  const use = (r) => { stopPolling(); onPaid(r); };

  if (!open) return null;
  const waiting = request?.status === "pending";
  const paid = request?.status === "paid";
  const failed = request && ["failed", "used", "error"].includes(request.status);
  const unclaimedRows = (unclaimed || []).filter((r) => !usedIds.includes(String(r._id)));

  return (
    <div className="fixed inset-0 z-[140] flex items-start justify-center overflow-y-auto bg-slate-950/45 px-4 py-6 backdrop-blur-[2px] sm:items-center">
      <div className="w-full max-w-sm border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 bg-[#0B3B2E] px-4 py-3">
          <span className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wide text-white"><FaMobileAlt /> M-Pesa Prompt</span>
          <button type="button" onClick={close} className="p-1 text-white/80 hover:bg-white/10"><FaTimes /></button>
        </div>

        <div className="flex border-b border-slate-200 text-[11px] font-bold">
          {[["send", "Send prompt"], ["unclaimed", "Already paid"]].map(([k, label]) => (
            <button key={k} type="button" disabled={waiting}
              onClick={() => setTab(k)}
              className={`flex-1 py-2 ${tab === k ? "border-b-2 border-[#0B3B2E] text-[#0B3B2E]" : "text-slate-500 hover:text-slate-700"} disabled:opacity-50`}>
              {label}
            </button>
          ))}
        </div>

        {tab === "send" ? (
          <div className="space-y-3 p-4">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-slate-500">Customer Phone</label>
                <input value={phone} onChange={(e) => setPhone(e.target.value)} disabled={waiting || paid} inputMode="tel" placeholder="0712345678"
                  className="h-7 w-full border border-slate-300 px-2.5 text-xs outline-none focus:border-[#0B3B2E] disabled:bg-slate-50" />
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-slate-500">Amount (KES)</label>
                <input value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ""))} disabled={waiting || paid} inputMode="numeric"
                  className="h-7 w-full border border-slate-300 px-2.5 text-right text-xs tabular-nums outline-none focus:border-[#0B3B2E] disabled:bg-slate-50" />
              </div>
            </div>
            {defaultAmount > Math.floor(defaultAmount) && !request && (
              <p className="text-[10px] text-slate-500">M-Pesa takes whole shillings — take the {kes(defaultAmount - Math.floor(defaultAmount))} cents in cash.</p>
            )}

            {request && (
              <div className={`border px-3 py-2 text-xs font-semibold ${paid ? "border-emerald-300 bg-emerald-50 text-emerald-800" : failed ? "border-red-200 bg-red-50 text-red-700" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
                {request.note && <div className="mb-1 font-normal">{request.note}</div>}
                {waiting && <span className="mr-1.5 inline-block h-2 w-2 animate-pulse rounded-full bg-amber-500 align-middle" />}
                {request.message}
                {waiting && gaveUp && <div className="mt-1 font-normal">No answer yet. If the customer paid, tap Check again — or look under Already paid later.</div>}
              </div>
            )}

            {paid ? (
              <button type="button" onClick={() => use(request)}
                className="flex w-full items-center justify-center gap-2 bg-[#0B3B2E] py-2.5 text-sm font-extrabold text-white hover:bg-[#0A3127]">
                <FaCheck /> Use {kes(request.paidAmount || request.amount)}
              </button>
            ) : waiting ? (
              <button type="button" onClick={checkAgain} disabled={!gaveUp}
                className="flex w-full items-center justify-center gap-2 border border-slate-300 py-2.5 text-xs font-bold text-slate-700 hover:border-[#0B3B2E] disabled:opacity-50">
                <FaRedoAlt /> {gaveUp ? "Check again" : "Waiting for the customer…"}
              </button>
            ) : (
              <button type="button" onClick={send} disabled={sending}
                className="flex w-full items-center justify-center gap-2 bg-[#0B3B2E] py-2.5 text-sm font-extrabold text-white hover:bg-[#0A3127] disabled:opacity-50">
                <FaMobileAlt /> {sending ? "Sending…" : failed ? "Send again" : "Send prompt"}
              </button>
            )}
          </div>
        ) : (
          <div className="p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Paid, not yet on a sale (last 3 days)</span>
              <button type="button" onClick={loadUnclaimed} disabled={loadingUnclaimed} className="p-1 text-slate-500 hover:text-[#0B3B2E]" title="Refresh"><FaRedoAlt className="text-[11px]" /></button>
            </div>
            {loadingUnclaimed && unclaimed === null ? (
              <p className="py-4 text-center text-xs text-slate-400">Loading…</p>
            ) : unclaimedRows.length === 0 ? (
              <p className="py-4 text-center text-xs text-slate-400">No unused M-Pesa payments.</p>
            ) : (
              <div className="max-h-64 divide-y divide-slate-100 overflow-y-auto border border-slate-200">
                {unclaimedRows.map((r) => (
                  <button key={r._id} type="button" onClick={() => use(r)}
                    className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs hover:bg-emerald-50">
                    <span className="min-w-0 truncate">
                      <span className="font-bold text-slate-800">{r.receiptNumber || "Confirmed"}</span>
                      <span className="text-slate-500"> · {r.phone}{r.paidAt ? ` · ${new Date(r.paidAt).toLocaleString("en-KE", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}` : ""}</span>
                    </span>
                    <span className="shrink-0 font-extrabold tabular-nums text-slate-800">{kes(r.paidAmount || r.amount)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default MpesaPromptModal;

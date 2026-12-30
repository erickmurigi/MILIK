// Numeric PIN keypad for the till (cashier sign-in and manager approvals).
//
//   <PinPad onSubmit={async (pin) => { ... throw new Error("Wrong PIN, try again") }} />
//
// Props
//   onSubmit(pin)  required. May return a promise; if it rejects, the pad clears, shakes and shows the
//                  error's message (err.response.data.message, then err.message).
//   length         the company's PIN length (usePinLength) — the pad signs in on the last digit, no OK needed
//   minLength=4, maxLength=6  used when no length is given. OK is enabled from minLength; reaching maxLength submits.
//   busy           disables the pad (e.g. while the parent is verifying)
//   error          an error message to show from the parent (shakes when it changes)
//   onCancel       optional — shows a Cancel button under the pad; Escape calls it too
//   keyboard=true  listen to the physical keyboard (digits, Backspace, Delete/Escape, Enter)
//   compact        smaller keys (for modals)
import React, { useCallback, useEffect, useRef, useState } from "react";
import { FaBackspace } from "react-icons/fa";
import { pinErrorMessage } from "./posPinUtils";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "clear", "0", "back"];

const SHAKE_CSS = `@keyframes milikPinShake{0%,100%{transform:translateX(0)}20%,60%{transform:translateX(-6px)}40%,80%{transform:translateX(6px)}}`;

const PinPad = ({
  onSubmit, length = null, minLength: minLen = 4, maxLength: maxLen = 6, busy = false, error = "", onCancel, keyboard = true, compact = false,
}) => {
  const minLength = length || minLen;
  const maxLength = length || maxLen;
  const [pin, setPin] = useState("");
  const [message, setMessage] = useState("");
  const [shake, setShake] = useState(0);
  const [working, setWorking] = useState(false);
  const pinRef = useRef("");
  pinRef.current = pin;
  const disabled = busy || working;

  useEffect(() => {
    if (!error) return;
    setMessage(error);
    setShake((n) => n + 1);
  }, [error]);

  const submit = useCallback(async (value) => {
    if (value.length < minLength || disabled) return;
    setWorking(true);
    setMessage("");
    try {
      await onSubmit(value);
      setPin("");
    } catch (err) {
      setPin("");
      setMessage(pinErrorMessage(err));
      setShake((n) => n + 1);
    } finally {
      setWorking(false);
    }
  }, [disabled, minLength, onSubmit]);

  const press = useCallback((key) => {
    if (disabled) return;
    const cur = pinRef.current;
    if (key === "clear") { setPin(""); return; }
    if (key === "back") { setPin(cur.slice(0, -1)); return; }
    if (key === "ok") { submit(cur); return; }
    if (!/^\d$/.test(key) || cur.length >= maxLength) return;
    const next = cur + key;
    setPin(next);
    if (message) setMessage("");
    if (next.length === maxLength) submit(next);
  }, [disabled, maxLength, message, submit]);

  useEffect(() => {
    if (!keyboard) return undefined;
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      // leave real text fields alone (a PIN pad inside a form with other inputs)
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") press("back");
      else if (e.key === "Delete") press("clear");
      else if (e.key === "Enter") press("ok");
      else if (e.key === "Escape" && onCancel) onCancel();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keyboard, press, onCancel]);

  const keyH = compact ? "h-11" : "h-14";
  const keyText = compact ? "text-lg" : "text-2xl";

  return (
    <div className="mx-auto w-full max-w-[280px] select-none">
      <style>{SHAKE_CSS}</style>
      <div
        key={shake}
        className="mb-2 flex h-6 items-center justify-center gap-2.5"
        style={shake ? { animation: "milikPinShake 0.35s ease-in-out" } : undefined}
        aria-label={`${pin.length} digits entered`}
      >
        {Array.from({ length: Math.max(minLength, pin.length || minLength) }).map((_, i) => (
          <span
            key={i}
            className={`h-3 w-3 border ${i < pin.length ? "border-[#0B3B2E] bg-[#0B3B2E]" : "border-slate-400 bg-white"}`}
          />
        ))}
      </div>
      <p className={`mb-2 min-h-[16px] text-center text-[11px] font-bold ${message ? "text-red-600" : "text-slate-400"}`} role="alert">
        {working ? "Checking…" : message || `Enter ${minLength === maxLength ? minLength : `${minLength}–${maxLength}`} digits`}
      </p>
      <div className="grid grid-cols-3 gap-1.5">
        {KEYS.map((k) => (
          <button
            key={k}
            type="button"
            disabled={disabled}
            onClick={() => press(k)}
            className={`${keyH} border border-slate-300 bg-white font-black text-slate-900 transition hover:border-[#0B3B2E] hover:bg-slate-50 active:bg-slate-100 disabled:opacity-50 ${k === "clear" ? "text-[11px] uppercase tracking-wide text-slate-600" : keyText}`}
            aria-label={k === "back" ? "Delete last digit" : k === "clear" ? "Clear" : k}
          >
            {k === "back" ? <FaBackspace className="mx-auto" /> : k === "clear" ? "Clear" : k}
          </button>
        ))}
      </div>
      <button
        type="button"
        disabled={disabled || pin.length < minLength}
        onClick={() => press("ok")}
        className={`mt-1.5 w-full ${compact ? "h-10" : "h-12"} bg-[#F85A00] text-sm font-black uppercase tracking-wide text-white transition hover:bg-[#D94E00] disabled:cursor-not-allowed disabled:opacity-50`}
      >
        {working ? "Checking…" : "OK"}
      </button>
      {onCancel && (
        <button type="button" onClick={onCancel} disabled={working}
          className="mt-1.5 h-8 w-full border border-slate-300 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
          Cancel
        </button>
      )}
    </div>
  );
};

export default PinPad;

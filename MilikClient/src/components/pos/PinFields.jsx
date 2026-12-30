// New PIN + confirm fields (two grid columns). value = { pin, confirm }. length = the company's PIN length.
import React from "react";

const inputClass =
  "h-7 w-full border border-slate-300 bg-white px-2.5 text-sm tracking-[0.3em] text-slate-900 outline-none focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20";

export const PinFields = ({ value, onChange, autoFocus = true, length = 4 }) => {
  const digitsOnly = (v) => String(v || "").replace(/\D/g, "").slice(0, length);
  return (
    <>
      <div>
        <label className="mb-1 block text-xs font-bold text-slate-900">New PIN</label>
        <input type="password" inputMode="numeric" autoComplete="new-password" autoFocus={autoFocus} className={inputClass} maxLength={length}
          value={value.pin} onChange={(e) => onChange({ ...value, pin: digitsOnly(e.target.value) })} placeholder={`${length} digits`} />
      </div>
      <div>
        <label className="mb-1 block text-xs font-bold text-slate-900">Type it again</label>
        <input type="password" inputMode="numeric" autoComplete="new-password" className={inputClass} maxLength={length}
          value={value.confirm} onChange={(e) => onChange({ ...value, confirm: digitsOnly(e.target.value) })} />
      </div>
      <p className="col-span-2 text-[11px] text-slate-600">
        {length} digits (set in POS settings). Easy PINs like 1111 or 1234 are not allowed, and no two people can share a PIN.
      </p>
    </>
  );
};

// Note-and-coin drawer count for closing a till (maths in ./cashCountMath.js).
import React from "react";
import { fmtAmt } from "./invHelpers";

import { NOTES, COINS, cashCountTotal } from "./cashCountMath";

const Row = ({ denom, value, onChange, autoFocus }) => {
  const qty = Math.max(0, Math.floor(Number(value || 0)));
  return (
    <label className="flex h-8 items-center gap-2 border-b border-slate-100 text-xs">
      <span className="w-14 text-right font-black tabular-nums text-slate-800">{denom.toLocaleString("en-KE")}</span>
      <span className="text-slate-400">×</span>
      <input
        type="number" inputMode="numeric" min="0" step="1" value={value ?? ""} placeholder="0" autoFocus={autoFocus}
        onChange={(e) => onChange(denom, e.target.value)}
        onFocus={(e) => e.target.select()}
        className="h-7 w-16 border border-slate-300 px-2 text-right text-sm tabular-nums outline-none focus:border-[#0B3B2E]"
      />
      <span className="ml-auto tabular-nums text-slate-600">{qty ? fmtAmt(qty * denom) : ""}</span>
    </label>
  );
};

const CashCount = ({ value, onChange, autoFocus = true }) => {
  const set = (denom, v) => onChange({ ...value, [denom]: v });
  const total = cashCountTotal(value);
  return (
    <div>
      <div className="grid grid-cols-2 gap-x-4">
        <div>
          <p className="mb-0.5 text-[10px] font-black uppercase tracking-wide text-slate-500">Notes</p>
          {NOTES.map((d, i) => <Row key={d} denom={d} value={value?.[d]} onChange={set} autoFocus={autoFocus && i === 0} />)}
        </div>
        <div>
          <p className="mb-0.5 text-[10px] font-black uppercase tracking-wide text-slate-500">Coins</p>
          {COINS.map((d) => <Row key={d} denom={d} value={value?.[d]} onChange={set} />)}
        </div>
      </div>
      <div className="mt-2 flex items-center justify-between bg-[#0B3B2E] px-3 py-2 text-white">
        <span className="text-[11px] font-black uppercase tracking-wide">Cash counted</span>
        <span className="text-lg font-black tabular-nums">KES {fmtAmt(total)}</span>
      </div>
    </div>
  );
};

export default CashCount;

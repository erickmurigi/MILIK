import React from "react";
import { FaHistory } from "react-icons/fa";

/** One thin line above a form whose draft came back: "Draft restored · Discard". */
export default function DraftNotice({ draft, className = "" }) {
  if (!draft?.restored) return null;
  return (
    <div role="status" className={`flex items-center gap-2 border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 ${className}`}>
      <FaHistory size={10} aria-hidden="true" />
      <span>Draft restored: what you typed earlier is back.</span>
      <button type="button" onClick={draft.discard} className="ml-auto font-bold underline hover:text-amber-900">Discard</button>
    </div>
  );
}

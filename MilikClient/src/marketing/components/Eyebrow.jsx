import React from "react";

/** Small bold orange uppercase tag used above every section heading, site-wide. */
export default function Eyebrow({ children }) {
  return <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-[#FF8C00]">{children}</p>;
}

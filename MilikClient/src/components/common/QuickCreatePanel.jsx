// The large slide-over a full-page form opens in when "+ Add new …" is used from another form (QuickCreate.jsx).
import React from "react";
import { FaTimes } from "react-icons/fa";
import MilikLoader from "./MilikLoader";

/** Large slide-over for a full-page form opened from another form. */
const QuickCreatePanel = ({ title, onClose, children }) => (
  <div className="fixed inset-0 z-[135] flex justify-end bg-slate-950/45 backdrop-blur-[1px]">
    <div className="flex h-full w-full max-w-6xl flex-col border-l border-slate-300 bg-slate-50 shadow-2xl">
      <div className="flex flex-shrink-0 items-center justify-between gap-3 bg-[#0B3B2E] px-4 py-2 text-white">
        <h2 className="truncate text-sm font-extrabold uppercase tracking-wide">{title}</h2>
        <button type="button" onClick={onClose} title="Close without saving" className="p-1 text-white/80 hover:bg-white/10 hover:text-white">
          <FaTimes />
        </button>
      </div>
      <div className="min-h-0 flex-1 p-2">{children}</div>
    </div>
  </div>
);

export const QuickCreateLoading = () => <div className="flex h-full items-center justify-center"><MilikLoader size="md" /></div>;

export default QuickCreatePanel;

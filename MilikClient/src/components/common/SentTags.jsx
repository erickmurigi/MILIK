// SMS / Email "sent" badges beside a record number (thin-row standard: one line, no extra column).
// etims = a KRA eTIMS status block ({ status, invoiceNumber, error }) — shows KRA / KRA PENDING / KRA FAILED.
import React from "react";

const base = "ml-1.5 border px-1 text-[9px] font-bold uppercase";
const tag = `${base} border-slate-300 text-slate-500`;
const day = (d) => new Date(d).toLocaleDateString("en-GB");

const KRA_TAGS = {
  sent:    { label: "KRA", cls: "border-emerald-300 text-emerald-700" },
  pending: { label: "KRA pending", cls: "border-amber-300 text-amber-700" },
  failed:  { label: "KRA failed", cls: "border-red-300 text-red-700" },
};

const kraTitle = (e) =>
  e.status === "sent" ? `Sent to KRA${e.invoiceNumber ? ` · ${e.invoiceNumber}` : ""}`
    : `${e.status === "failed" ? "KRA did not accept it" : "Waiting to reach KRA"}${e.error ? ` · ${e.error}` : ""}`;

const SentTags = ({ smsAt, emailAt, etims }) => {
  const kra = etims && KRA_TAGS[etims.status];
  return (
    <>
      {smsAt && <span className={tag} title={`SMS sent ${day(smsAt)}`}>SMS</span>}
      {emailAt && <span className={tag} title={`Emailed ${day(emailAt)}`}>EMAIL</span>}
      {kra && <span className={`${base} ${kra.cls}`} title={kraTitle(etims)}>{kra.label}</span>}
    </>
  );
};

export default SentTags;

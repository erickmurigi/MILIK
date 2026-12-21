import React from "react";
import AppSelect from "../../components/common/AppSelect";
import { differsFromRule } from "./saleCollectionRule";

// "Who received this payment" on every payment form. A project with a "Buyers pay to" setting
// (getDeal's collectionRule) preselects it; recording a payment differently needs a reason — the
// server enforces the same (paymentsController.js collectionOverride).

const COLLECTED_OPTIONS = [
  { value: "direct", label: "Direct to company" },
  { value: "advocate_trust", label: "Via advocate trust account" },
];

export default function SalePaymentCollectionFields({ form, setForm, rule, useAdvocates, advocateFormOptions, labelClass, inputClass, className = "grid grid-cols-2 gap-2" }) {
  if (!useAdvocates && !rule) return null;
  const differs = differsFromRule(form, rule);
  return (
    <>
      <div className={className}>
        <div>
          <AppSelect
            label="Collected"
            value={form.collectionMethod}
            onChange={(v) => setForm((f) => ({ ...f, collectionMethod: v ?? "direct", advocate: v === "advocate_trust" ? f.advocate || String(rule?.advocate || "") : "", cashbook: v === "advocate_trust" ? "" : f.cashbook }))}
            options={COLLECTED_OPTIONS}
            size="sm"
          />
          {rule && !differs && <p className="mt-1 text-[10px] text-slate-500">As set on {rule.projectName}.</p>}
        </div>
        {form.collectionMethod === "advocate_trust" && (
          <div>
            <AppSelect label="Advocate" required value={form.advocate} onChange={(v) => setForm((f) => ({ ...f, advocate: v ?? "" }))} options={advocateFormOptions} placeholder="Select advocate…" size="sm" searchable />
          </div>
        )}
      </div>
      {differs && (
        <div className={className.includes("col-span") ? className : ""}>
          <label className={labelClass}>Why is this one different?<span className="ml-0.5 font-black text-red-600">*</span></label>
          <input
            value={form.collectionOverrideReason || ""}
            onChange={(e) => setForm((f) => ({ ...f, collectionOverrideReason: e.target.value }))}
            className={inputClass}
            placeholder={`${rule.projectName} normally has buyers pay ${rule.method === "advocate_trust" ? "the advocate" : "the company"}`}
            maxLength={300}
          />
        </div>
      )}
    </>
  );
}

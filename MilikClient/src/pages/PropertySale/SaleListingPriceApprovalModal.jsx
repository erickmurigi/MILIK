import React, { useState } from "react";
import { toast } from "react-toastify";
import { saleApi, fmtKES } from "../../services/propertySaleApi";
import Modal from "../../components/common/Modal";
import CurrencyInput from "../../components/common/CurrencyInput";

const labelClass = "mb-1 block text-xs font-bold text-slate-900";
const inputClass = "w-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20";

// Approves (or clears) a discounted selling price on a listing — a separate, elevated-permission
// action from editing the listing itself (sale-listings:approve, not :update). Submitting the
// standard price itself clears a previously-approved discount back to standard.
export default function SaleListingPriceApprovalModal({ listing, onClose, onApproved }) {
  const [approvedPrice, setApprovedPrice] = useState(listing.approvedPrice ?? listing.askingPrice);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  const discount = Math.max(0, Number(listing.askingPrice || 0) - Number(approvedPrice || 0));

  const handleSave = async () => {
    const price = Number(approvedPrice);
    if (!Number.isFinite(price) || price < 0) return toast.warning("Enter a valid price");
    if (price > listing.askingPrice) return toast.warning("Approved price cannot exceed the standard selling price");
    if (discount > 0 && !reason.trim()) return toast.warning("A reason is required when approving a discount");
    setSaving(true);
    try {
      await saleApi.approveListingPrice(listing._id, { approvedPrice: price, reason: reason.trim() });
      toast.success(discount > 0 ? "Discount approved" : "Price cleared back to standard");
      await onApproved?.();
      onClose();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to approve price");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title="Approve Selling Price"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button type="button" onClick={handleSave} disabled={saving} className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
            {saving ? "Saving…" : "Save Approval"}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between border border-slate-100 bg-slate-50 px-3 py-2">
          <span className="text-xs font-semibold text-slate-500">Standard Selling Price</span>
          <span className="text-sm font-black text-slate-900">Ksh {fmtKES(listing.askingPrice)}</span>
        </div>
        <div>
          <label className={labelClass}>Approved Selling Price (KES)</label>
          <CurrencyInput value={approvedPrice} onChange={(e) => setApprovedPrice(e.target.value)} inputClassName={inputClass} prefix="" placeholder="e.g. 4,400,000" />
        </div>
        {discount > 0 && (
          <div className="border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-700">
            Discount: Ksh {fmtKES(discount)} ({((discount / listing.askingPrice) * 100).toFixed(1)}%)
          </div>
        )}
        <div>
          <label className={labelClass}>Reason{discount > 0 ? "" : " (optional)"}</label>
          <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className="w-full border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-[#0B3B2E] focus:outline-none" placeholder="Why this discount is approved…" />
        </div>
      </div>
    </Modal>
  );
}

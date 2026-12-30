// "Set my till PIN" — any signed-in user sets their own PIN; their account password confirms it is them.
//   {open && <MyPinModal onClose={() => setOpen(false)} onSaved={() => ...} />}
import React, { useState } from "react";
import { toast } from "react-toastify";
import Modal from "../common/Modal";
import { posPinsApi } from "../../services/inventoryApi";
import { PinFields } from "./PinFields";
import { pinFieldsError } from "./posPinUtils";
import { usePinLength } from "./usePinLength";

const inputClass =
  "h-7 w-full border border-slate-300 bg-white px-2.5 text-sm text-slate-900 outline-none focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20";
const footerBtn = "inline-flex h-8 items-center gap-1.5 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const footerPrimary = "inline-flex h-8 items-center gap-1.5 bg-[#0B3B2E] px-4 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60";

const MyPinModal = ({ onClose, onSaved }) => {
  const [pins, setPins] = useState({ pin: "", confirm: "" });
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const pinLength = usePinLength();

  const submit = async (e) => {
    e.preventDefault();
    const bad = pinFieldsError(pins, pinLength);
    if (bad) { toast.error(bad); return; }
    if (!password) { toast.error("Enter your password"); return; }
    setSaving(true);
    try {
      await posPinsApi.setMyPin(pins.pin, password);
      toast.success("Your PIN is saved");
      onSaved?.();
      onClose();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Could not save your PIN");
      setSaving(false);
    }
  };

  return (
    <Modal
      title="My till PIN"
      onClose={onClose}
      size="sm"
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          <button type="submit" form="my-pin-form" disabled={saving} className={footerPrimary}>{saving ? "Saving…" : "Save PIN"}</button>
        </>
      }
    >
      <form id="my-pin-form" onSubmit={submit} className="grid grid-cols-2 gap-x-3 gap-y-2">
        <PinFields value={pins} onChange={setPins} length={pinLength} />
        <div className="col-span-2">
          <label className="mb-1 block text-xs font-bold text-slate-900">Your sign-in password</label>
          <input type="password" autoComplete="current-password" className={inputClass} value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
      </form>
    </Modal>
  );
};

export default MyPinModal;

// Till lock screen. The hook that keeps the PIN cashier for this till is ./useCashierPin.js.
//
//   const pin = useCashierPin(companyId, tillId, { idleMinutes: settings.pinIdleLockMinutes, enabled: true });
//   ...
//   <CashierLock open={pin.locked} tillName="Till 1" onUnlocked={pin.unlock} />
//   // send pin.cashierToken as body.cashierToken on createSale / createReturn / voidSale / cash-out
//   // after a sale, when settings.requirePinPerSale: pin.lock()
//   // on an API error where cashierPinExpired(err): pin.lock()
//
// The token lives in sessionStorage per company + till (gone when the tab closes), and the till locks
// itself after `idleMinutes` with no taps or keys (0 = never) and when the token's shift time runs out.
import React, { useCallback } from "react";
import { FaLock } from "react-icons/fa";
import PinPad from "./PinPad";
import { usePinLength } from "./usePinLength";
import { posPinsApi } from "../../services/inventoryApi";

/**
 * Full-screen lock over the till. onUnlocked({ token, userId, name, expiresIn }) — pass it to useCashierPin's unlock.
 * Optional: tillName (shown under the title), onExit (a "Leave the till" link, e.g. back to the dashboard).
 */
const CashierLock = ({ open, onUnlocked, tillName = "", onExit }) => {
  const pinLength = usePinLength();
  const verify = useCallback(async (pin) => {
    const result = await posPinsApi.verifyPin({ pin, purpose: "cashier" });
    onUnlocked(result);
  }, [onUnlocked]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[125] flex items-center justify-center bg-[#0B3B2E] px-4" role="dialog" aria-modal="true" aria-label="Till locked">
      <div className="w-full max-w-sm border border-white/10 bg-white px-5 py-6 shadow-2xl">
        <div className="mb-4 text-center">
          <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center bg-[#F85A00] text-white"><FaLock /></div>
          <h2 className="text-sm font-black uppercase tracking-wide text-slate-900">Enter your PIN to start selling</h2>
          {tillName && <p className="mt-0.5 text-[11px] text-slate-500">{tillName}</p>}
        </div>
        <PinPad onSubmit={verify} length={pinLength} />
        {onExit && (
          <button type="button" onClick={onExit} className="mt-3 w-full text-center text-[11px] font-bold text-slate-500 hover:text-slate-800">
            Leave the till
          </button>
        )}
      </div>
    </div>
  );
};

export default CashierLock;

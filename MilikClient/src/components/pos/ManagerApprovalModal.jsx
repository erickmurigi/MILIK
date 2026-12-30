// Manager PIN approval at the till.
//
// Usage (once per page) — the hook lives in ./useManagerApproval.jsx:
//   const { requestApproval, approvalModal } = useManagerApproval();
//   ...
//   const token = await requestApproval("override", "Price of Sugar 1kg from 120 to 100");
//   if (!token) return;            // cancelled
//   await inventoryApi.createSale({ ...body, approvalToken: token });
//   ...
//   return <>{page}{approvalModal}</>;
//
// action: "override" | "void" | "refund" | "cashout" (the server's APPROVAL_ACTIONS keys).
// The token is single-use and lasts 10 minutes; ask again for each action.
import React, { useCallback } from "react";
import { FaUserShield } from "react-icons/fa";
import Modal from "../common/Modal";
import PinPad from "./PinPad";
import { usePinLength } from "./usePinLength";
import { posPinsApi } from "../../services/inventoryApi";
import { APPROVAL_LABELS } from "./posPinUtils";

/** The modal on its own. onApproved({ token, userId, name }) / onCancel(). */
const ManagerApprovalModal = ({ action, reason, onApproved, onCancel }) => {
  const pinLength = usePinLength();
  const verify = useCallback(async (pin) => {
    const result = await posPinsApi.verifyPin({ pin, purpose: "approve", action });
    onApproved(result);
  }, [action, onApproved]);

  return (
    <Modal
      title={`Manager approval — ${APPROVAL_LABELS[action] || "Approval"}`}
      icon={<FaUserShield />}
      onClose={onCancel}
      size="sm"
    >
      <div className="space-y-3">
        <p className="text-center text-xs text-slate-700">
          {reason ? <><span className="font-bold text-slate-900">{reason}</span><br /></> : null}
          A manager types their PIN to allow this once.
        </p>
        <PinPad onSubmit={verify} onCancel={onCancel} length={pinLength} compact />
      </div>
    </Modal>
  );
};

export default ManagerApprovalModal;

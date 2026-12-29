// Manager PIN approval as a promise. See ManagerApprovalModal.jsx for usage.
import React, { useCallback, useRef, useState } from "react";
import ManagerApprovalModal from "./ManagerApprovalModal";

/**
 * requestApproval(action, reason?) => Promise<string | null> — opens the modal and resolves with the
 * approval token, or null when cancelled. approvalModal must be rendered by the caller.
 * lastApprover holds { userId, name } of the most recent approver (e.g. to show "Approved by …").
 */
export const useManagerApproval = () => {
  const [request, setRequest] = useState(null); // { action, reason }
  const [lastApprover, setLastApprover] = useState(null);
  const resolver = useRef(null);

  const finish = useCallback((value) => {
    const resolve = resolver.current;
    resolver.current = null;
    setRequest(null);
    if (resolve) resolve(value);
  }, []);

  const requestApproval = useCallback((action, reason = "") => {
    if (resolver.current) resolver.current(null); // a second request replaces the first
    return new Promise((resolve) => {
      resolver.current = resolve;
      setRequest({ action, reason });
    });
  }, []);

  const onApproved = useCallback((result) => {
    setLastApprover({ userId: result.userId, name: result.name });
    finish(result.token);
  }, [finish]);
  const onCancel = useCallback(() => finish(null), [finish]);

  const approvalModal = request ? (
    <ManagerApprovalModal action={request.action} reason={request.reason} onApproved={onApproved} onCancel={onCancel} />
  ) : null;

  return { requestApproval, approvalModal, lastApprover };
};

export default useManagerApproval;

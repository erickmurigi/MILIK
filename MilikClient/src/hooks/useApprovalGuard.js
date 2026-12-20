import { useCallback, useEffect } from "react";
import { useDispatch, useSelector } from "react-redux";
import { fetchCompanySettings, selectCompanySettings } from "../redux/companySettingsRedux";
import { selectCurrentCompany, selectCurrentUser } from "../redux/selectors";

// Maker-checker in the browser: returns a function that, given a document's preparer id(s), says why
// the current user can't approve it ("" when they can). The server enforces the same rule; this only
// lets Approve buttons show as disabled with the reason instead of failing on click.
// `differentApproverEnforced` comes from the company settings (setting ON and more than one active user).
export const selfApprovalReason = (label = "document") =>
  `You prepared this ${label}, so a different person must approve it.`;

export default function useApprovalGuard() {
  const dispatch = useDispatch();
  const settings = useSelector(selectCompanySettings);
  const currentUser = useSelector(selectCurrentUser);
  const companyId = useSelector(selectCurrentCompany)?._id;

  useEffect(() => {
    if (companyId) dispatch(fetchCompanySettings(companyId));
  }, [dispatch, companyId]);

  const enforced = settings?.differentApproverEnforced === true;
  // Per document (Settings → Approval Controls): { journal_entry: true, commission_payout: false, ... },
  // matched by the same words the pages already pass as `label`.
  const enforcedFor = settings?.differentApproverEnforcedFor;
  const docs = settings?.approvalDocuments;
  const userId = String(currentUser?._id || currentUser?.id || "");
  const userEmail = String(currentUser?.email || "").trim().toLowerCase();

  // preparers: user ids / populated users, or email addresses (HR employees have no user link)
  return useCallback((preparers, label = "document") => {
    const doc = docs?.find((d) => d.labels?.includes(label));
    const on = doc && enforcedFor && typeof enforcedFor[doc.key] === "boolean" ? enforcedFor[doc.key] : enforced;
    if (!on || !userId) return "";
    const list = Array.isArray(preparers) ? preparers : [preparers];
    const mine = list.some((p) => {
      const value = String(p?._id || p || "").trim();
      return value.includes("@") ? Boolean(userEmail) && value.toLowerCase() === userEmail : value === userId;
    });
    return mine ? selfApprovalReason(label) : "";
  }, [enforced, enforcedFor, docs, userId, userEmail]);
}

// Approval rules on mobile, matching the web app:
//  - can(resource, action, module): the user's right, from their permissions.
//  - selfBlock(preparers, label): why the user can't approve a document they prepared ("" if they can).
//    Only applies when the company enforces a different approver (setting on, more than one user).
//  - requireJournalApproval: journals must be approved before posting.
// Company settings come from the shared loader (utils/companySettings.ts).
import { useCallback, useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import { RootState } from '../redux/store';
import { loadCompanySettings } from '../utils/companySettings';
import { hasCompanyPermission } from '../utils/permissions';

type ApprovalSettings = { differentApproverEnforced: boolean; requireJournalApproval: boolean };

const cache = new Map<string, ApprovalSettings>();
const DEFAULTS: ApprovalSettings = { differentApproverEnforced: false, requireJournalApproval: false };

// No settings access: fall back to showing actions; the server still decides.
const loadApprovalSettings = (companyId: string): Promise<ApprovalSettings> =>
  loadCompanySettings(companyId).then((s) => {
    if (!s) return DEFAULTS;
    const out = { differentApproverEnforced: s.differentApproverEnforced === true, requireJournalApproval: s.requireJournalApproval === true };
    cache.set(companyId, out);
    return out;
  });

export const selfApprovalReason = (label = 'document') =>
  `You prepared this ${label}, so a different person must approve it.`;

export function useApprovals() {
  const { user, company } = useSelector((s: RootState) => s.auth);
  const companyId = String(company?._id || user?.company?._id || user?.company || '');
  const [settings, setSettings] = useState<ApprovalSettings>(() => cache.get(companyId) ?? DEFAULTS);

  useEffect(() => {
    if (!companyId) return;
    let alive = true;
    loadApprovalSettings(companyId).then((s) => { if (alive) setSettings(s); });
    return () => { alive = false; };
  }, [companyId]);

  const userId = String(user?._id || user?.id || '');
  const userEmail = String(user?.email || '').trim().toLowerCase();

  const can = useCallback(
    (resource: string, action: string, moduleKey?: string) => hasCompanyPermission(user, company, resource, action, moduleKey),
    [user, company],
  );

  const selfBlock = useCallback((preparers: unknown, label = 'document') => {
    if (!settings.differentApproverEnforced || !userId) return '';
    const list = Array.isArray(preparers) ? preparers : [preparers];
    const mine = list.some((p: any) => {
      const v = String(p?._id || p || '').trim();
      if (!v) return false;
      return v.includes('@') ? !!userEmail && v.toLowerCase() === userEmail : v === userId;
    });
    return mine ? selfApprovalReason(label) : '';
  }, [settings.differentApproverEnforced, userId, userEmail]);

  return { can, selfBlock, requireJournalApproval: settings.requireJournalApproval };
}

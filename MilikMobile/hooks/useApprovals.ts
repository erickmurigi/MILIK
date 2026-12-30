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
import { useSettingsVersion } from '../utils/settingsSync';
import { hasCompanyPermission } from '../utils/permissions';

type ApprovalSettings = {
  differentApproverEnforced: boolean;
  requireJournalApproval: boolean;
  // Per document (web Settings → Approval Controls), matched by the label words screens already pass
  enforcedFor: Record<string, boolean>;
  docs: { key: string; labels?: string[] }[];
};

const cache = new Map<string, ApprovalSettings>();
const DEFAULTS: ApprovalSettings = { differentApproverEnforced: false, requireJournalApproval: false, enforcedFor: {}, docs: [] };

// No settings access: fall back to showing actions; the server still decides.
const loadApprovalSettings = (companyId: string): Promise<ApprovalSettings> =>
  loadCompanySettings(companyId).then((s) => {
    if (!s) return DEFAULTS;
    const out: ApprovalSettings = {
      differentApproverEnforced: s.differentApproverEnforced === true,
      requireJournalApproval: s.requireJournalApproval === true,
      enforcedFor: s.differentApproverEnforcedFor && typeof s.differentApproverEnforcedFor === 'object' ? s.differentApproverEnforcedFor : {},
      docs: Array.isArray(s.approvalDocuments) ? s.approvalDocuments : [],
    };
    cache.set(companyId, out);
    return out;
  });

export const selfApprovalReason = (label = 'document') =>
  `You prepared this ${label}, so a different person must approve it.`;

export function useApprovals() {
  const { user, company } = useSelector((s: RootState) => s.auth);
  const companyId = String(company?._id || user?.company?._id || user?.company || '');
  const [settings, setSettings] = useState<ApprovalSettings>(() => cache.get(companyId) ?? DEFAULTS);
  const ver = useSettingsVersion('companySettings');

  useEffect(() => {
    if (!companyId) return;
    let alive = true;
    loadApprovalSettings(companyId).then((s) => { if (alive) setSettings(s); });
    return () => { alive = false; };
  }, [companyId, ver]);

  const userId = String(user?._id || user?.id || '');
  const userEmail = String(user?.email || '').trim().toLowerCase();

  const can = useCallback(
    (resource: string, action: string, moduleKey?: string) => hasCompanyPermission(user, company, resource, action, moduleKey),
    [user, company],
  );

  const selfBlock = useCallback((preparers: unknown, label = 'document') => {
    const doc = settings.docs.find((d) => d.labels?.includes(label));
    const on = doc && typeof settings.enforcedFor[doc.key] === 'boolean' ? settings.enforcedFor[doc.key] : settings.differentApproverEnforced;
    if (!on || !userId) return '';
    const list = Array.isArray(preparers) ? preparers : [preparers];
    const mine = list.some((p: any) => {
      const v = String(p?._id || p || '').trim();
      if (!v) return false;
      return v.includes('@') ? !!userEmail && v.toLowerCase() === userEmail : v === userId;
    });
    return mine ? selfApprovalReason(label) : '';
  }, [settings, userId, userEmail]);

  return { can, selfBlock, requireJournalApproval: settings.requireJournalApproval };
}

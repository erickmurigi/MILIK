// Approval rules on mobile, matching the web app:
//  - can(resource, action, module): the user's right, from their permissions.
//  - selfBlock(preparers, label): why the user can't approve a document they prepared ("" if they can).
//    Only applies when the company enforces a different approver (setting on, more than one user).
//  - requireJournalApproval: journals must be approved before posting.
// Company settings are fetched once per company and reused for 5 minutes.
import { useCallback, useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import { RootState } from '../redux/store';
import api from '../services/api';
import { hasCompanyPermission } from '../utils/permissions';

type ApprovalSettings = { differentApproverEnforced: boolean; requireJournalApproval: boolean };

const TTL = 5 * 60_000;
const cache = new Map<string, { at: number; data: ApprovalSettings }>();
const inflight = new Map<string, Promise<ApprovalSettings>>();
const DEFAULTS: ApprovalSettings = { differentApproverEnforced: false, requireJournalApproval: false };

function loadApprovalSettings(companyId: string): Promise<ApprovalSettings> {
  const hit = cache.get(companyId);
  if (hit && Date.now() - hit.at < TTL) return Promise.resolve(hit.data);
  const pending = inflight.get(companyId);
  if (pending) return pending;
  const p = api.get(`/company-settings/${companyId}`)
    .then(({ data }) => {
      const s = data?.data ?? data ?? {};
      const out: ApprovalSettings = {
        differentApproverEnforced: s.differentApproverEnforced === true,
        requireJournalApproval: s.requireJournalApproval === true,
      };
      cache.set(companyId, { at: Date.now(), data: out });
      return out;
    })
    .catch(() => DEFAULTS) // no settings access: fall back to showing actions; the server still decides
    .finally(() => inflight.delete(companyId));
  inflight.set(companyId, p);
  return p;
}

export const selfApprovalReason = (label = 'document') =>
  `You prepared this ${label}, so a different person must approve it.`;

export function useApprovals() {
  const { user, company } = useSelector((s: RootState) => s.auth);
  const companyId = String(company?._id || user?.company?._id || user?.company || '');
  const [settings, setSettings] = useState<ApprovalSettings>(() => cache.get(companyId)?.data ?? DEFAULTS);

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

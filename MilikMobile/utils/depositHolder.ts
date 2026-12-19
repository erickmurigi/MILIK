// Who holds a new tenant's deposit by default — same rule as the web (MilikClient/src/utils/depositHolder.js):
// self-managing company or pure Letting property → landlord; otherwise the property's own setting;
// otherwise the company default from Operational Settings → Deposit Holder.
export type DepositHolder = 'Management Company' | 'Landlord';

export function resolveDefaultDepositHolder({ selfManaging = false, property = null, companyDefault = '' }: {
  selfManaging?: boolean;
  property?: { letManage?: string; depositHeldBy?: string } | null;
  companyDefault?: string;
}): DepositHolder {
  if (selfManaging) return 'Landlord';
  if (String(property?.letManage || '').toLowerCase() === 'letting') return 'Landlord';
  const holder = property?.depositHeldBy || companyDefault;
  return String(holder || '').toLowerCase() === 'landlord' ? 'Landlord' : 'Management Company';
}

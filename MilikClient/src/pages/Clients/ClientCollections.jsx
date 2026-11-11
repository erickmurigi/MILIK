import React, { useEffect } from 'react';
import { useTabState } from '../../hooks/useTabState';
import { useSearchParams } from 'react-router-dom';
import ClientsShell from './ClientsShell';
import { TabStrip } from '../../components/Clients/clientUi';
import {
  DunningPreviewPanel, DunningLogPanel, PromisesPanel, DisputesPanel, LateInterestPanel,
} from '../../components/Clients/CollectionsPanels';

const TABS = [
  { key: 'today', label: "Today's reminders" },
  { key: 'promises', label: 'Promises to pay' },
  { key: 'disputes', label: 'Disputes' },
  { key: 'log', label: 'Reminder log' },
  { key: 'interest', label: 'Late interest' },
];

const ClientCollections = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  // ?tab= is dropped when the tab bar navigates back, so the last tab is also kept in tab state.
  const [savedTab, setSavedTab] = useTabState('/clients/collections:tab', 'today');
  const isTab = (key) => TABS.some((t) => t.key === key);
  const urlTab = searchParams.get('tab');
  const tab = isTab(urlTab) ? urlTab : isTab(savedTab) ? savedTab : 'today';
  useEffect(() => { if (isTab(urlTab)) setSavedTab(urlTab); }, [urlTab, setSavedTab]);
  const setTab = (key) => { setSavedTab(key); setSearchParams({ tab: key }, { replace: true }); };

  return (
    <ClientsShell>
      <TabStrip tabs={TABS} active={tab} onChange={setTab} />
      <div className="flex min-h-0 flex-1 flex-col">
        {tab === 'today' && <DunningPreviewPanel />}
        {tab === 'promises' && <PromisesPanel />}
        {tab === 'disputes' && <DisputesPanel />}
        {tab === 'log' && <DunningLogPanel />}
        {tab === 'interest' && <LateInterestPanel />}
      </div>
    </ClientsShell>
  );
};

export default ClientCollections;

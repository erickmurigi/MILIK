// Collections: payments coming in from outside Milik, one tab per channel the company has set up
// (M-Pesa, Co-op, KCB notifications to match, and Equity payment links). A company with M-Pesa only
// sees no tabs. Opened with ?channel=equity&tenant=<id>&name=<name>&amount=<n> from a tenant's page to
// send that tenant a link straight away.
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Screen, Segmented, EmptyState } from '../../../../components/milik';
import MilikLoader from '../../../../components/ui/MilikLoader';
import NotificationList from '../../../../components/collections/NotificationList';
import EquityLinks from '../../../../components/collections/EquityLinks';
import { CHANNELS, ChannelKey, collectionChannels } from '../../../../services/collections';

export default function CollectionsScreen() {
  const params = useLocalSearchParams<{ channel?: string; tenant?: string; name?: string; amount?: string }>();
  const [channels, setChannels] = useState<ChannelKey[] | null>(null);
  const [channel, setChannel] = useState<ChannelKey>((params.channel as ChannelKey) || 'mpesa');

  useEffect(() => {
    let alive = true;
    collectionChannels().then((list) => {
      if (!alive) return;
      setChannels(list);
      setChannel((current) => (list.includes(current) ? current : list[0] ?? 'mpesa'));
    });
    return () => { alive = false; };
  }, []);

  if (!channels) return <Screen><MilikLoader fullscreen /></Screen>;
  if (!channels.length) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" title="No access" message="You don't have access to any payment channel. Ask your administrator." />
      </Screen>
    );
  }

  const start = params.channel === 'equity' && params.tenant
    ? { tenantId: String(params.tenant), tenantName: String(params.name || ''), amount: params.amount ? String(params.amount) : undefined }
    : undefined;

  return (
    <Screen>
      {channels.length > 1 ? (
        <Segmented items={channels.map((k) => ({ key: k, label: CHANNELS[k].label }))} value={channel} onChange={setChannel} icon="wallet-outline" />
      ) : null}
      {/* keyed, so each channel starts with its own filters and list */}
      <View style={{ flex: 1 }} key={channel}>
        {channel === 'equity' ? <EquityLinks start={start} /> : <NotificationList channel={channel} />}
      </View>
    </Screen>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, Linking } from 'react-native';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SummaryHeader, Section, KeyValue, ListRow, RowSeparator, ActionBar, Button, ErrorState, theme,
} from '../../../../components/milik';
import { apiError } from '../../../../utils/pmsFormat';
import { milikAlert } from '../../../../components/milik/dialog';
import { useTerms } from '../../../../utils/terms';

type Landlord = {
  _id:            string;
  landlordName:   string;
  landlordCode:   string;
  landlordType?:  string;
  status?:        string;
  email?:         string;
  phoneNumber?:   string | null;
  mobileNumber?:  string;
  postalAddress?: string;
  location?:      string;
  bankName?:      string;
  branchName?:    string;
  accountName?:   string;
  accountNumber?: string;
};

type Stats = {
  totalProperties:    number;
  activeProperties:   number;
  archivedProperties: number;
  totalUnits:         number;
  occupiedUnits:      number;
  vacantUnits:        number;
  occupancyRate:      number;
};

/** Key/value rows with empty values dropped, so the last visible row has no divider. */
function KVList({ rows }: { rows: { label: string; value?: string | null }[] }) {
  const shown = rows.filter(r => r.value);
  return <>{shown.map((r, i) => <KeyValue key={r.label} label={r.label} value={r.value} last={i === shown.length - 1} />)}</>;
}

export default function LandlordDetailScreen() {
  const T = useTerms();
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [landlord,   setLandlord]   = useState<Landlord | null>(null);
  const [stats,      setStats]      = useState<Stats | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);

  const load = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    if (mode === 'refresh') setRefreshing(true); else setLoading(true);
    try {
      const [landlordRes, statsRes] = await Promise.all([
        api.get(`/landlords/${id}`),
        api.get(`/landlords/stats/${id}`),
      ]);
      setLandlord(landlordRes.data?.data ?? null);
      setStats(statsRes.data?.data ?? null);
      setError(null);
    } catch (err) {
      setError(apiError(err, 'Could not load this landlord.'));
    } finally { setLoading(false); setRefreshing(false); }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  if (loading) {
    return (
      <Screen>
        <Stack.Screen options={{ title: T.landlord }} />
        <MilikLoader fullscreen />
      </Screen>
    );
  }

  if (!landlord) {
    return (
      <Screen>
        <Stack.Screen options={{ title: T.landlord }} />
        <ErrorState message={error ?? `${T.landlord} not found`} onRetry={() => load()} />
      </Screen>
    );
  }

  const hasBankDetails = !!(landlord.bankName || landlord.accountName || landlord.accountNumber);
  const nameParam = encodeURIComponent(landlord.landlordName || '');
  const links = [
    { icon: 'cash-outline',          title: T.receipts,      route: `/pms/landlords/receipts?landlord=${id}&landlordName=${nameParam}` },
    { icon: 'document-text-outline', title: 'Statements',      route: `/pms/landlords/statements?landlordId=${id}&landlordName=${nameParam}` },
    // Read-only visibility only — see the Landlord Module plan's Phase 5 note on why
    // create/disburse/run/recover/reverse stay web-only for these two features.
    { icon: 'trending-up-outline',   title: 'Advancements',    route: `/pms/landlords/advancements?landlord=${id}` },
    { icon: 'repeat-outline',        title: 'Standing orders', route: `/pms/landlords/standing-orders?landlord=${id}` },
  ] as const;

  return (
    <>
      <Stack.Screen options={{ title: landlord.landlordName || T.landlord }} />
      <Screen>
        <ScrollView
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
        >
          <SummaryHeader
            overline={landlord.landlordCode}
            title={landlord.landlordName}
            subtitle={landlord.landlordType || 'Individual'}
            status={landlord.status || 'Active'}
            statusTone={landlord.status === 'Archived' ? 'neutral' : 'success'}
            meta={[
              { icon: 'call-outline', text: landlord.phoneNumber },
              { icon: 'location-outline', text: landlord.location },
            ]}
          />

          {stats ? (
            <Section title="Portfolio">
              <View style={styles.statsGrid}>
                {[
                  { label: 'Active properties', value: String(stats.activeProperties) },
                  { label: T.units, value: String(stats.totalUnits) },
                  { label: 'Occupancy', value: `${stats.occupancyRate}%` },
                ].map((st, i) => (
                  <View key={st.label} style={[styles.statCell, i > 0 && styles.statCellBorder]}>
                    <Text style={styles.statValue}>{st.value}</Text>
                    <Text style={styles.statLabel}>{st.label}</Text>
                  </View>
                ))}
              </View>
              {stats.archivedProperties > 0 ? (
                <Text style={styles.statFooter}>{stats.archivedProperties} archived propert{stats.archivedProperties === 1 ? 'y' : 'ies'}</Text>
              ) : null}
            </Section>
          ) : null}

          <Section title="Contact">
            <KVList rows={[
              { label: 'Email', value: landlord.email && landlord.email !== '-' ? landlord.email : null },
              { label: 'Phone', value: landlord.phoneNumber },
              { label: 'M-Pesa', value: landlord.mobileNumber },
              { label: 'Location', value: landlord.location },
              { label: 'Postal address', value: landlord.postalAddress },
            ]} />
          </Section>

          {hasBankDetails ? (
            <Section title="Bank details">
              <KVList rows={[
                { label: 'Bank', value: landlord.bankName },
                { label: 'Branch', value: landlord.branchName },
                { label: 'Account name', value: landlord.accountName },
                { label: 'Account no.', value: landlord.accountNumber },
              ]} />
            </Section>
          ) : null}

          <Section title="Financials" padded={false}>
            {links.map((l, i) => (
              <View key={l.title}>
                {i > 0 ? <RowSeparator /> : null}
                <ListRow leadingIcon={l.icon} title={l.title} chevron onPress={() => router.push(l.route as any)} />
              </View>
            ))}
          </Section>
        </ScrollView>

        <ActionBar>
          {landlord.phoneNumber ? (
            <Button
              title="Call"
              icon="call-outline"
              variant="outline"
              flex
              onPress={() => Linking.openURL(`tel:${landlord.phoneNumber}`).catch(() => milikAlert('Cannot call', 'This device cannot place calls.'))}
            />
          ) : null}
          <Button title="Edit landlord" icon="create-outline" flex onPress={() => router.push(`/pms/landlords/new?editId=${id}` as any)} />
        </ActionBar>
      </Screen>
    </>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },

  statsGrid:      { flexDirection: 'row', paddingVertical: space.md },
  statCell:       { flex: 1, alignItems: 'center', gap: 2 },
  statCellBorder: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: color.border },
  statValue:      { fontSize: 18, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'] },
  statLabel:      { fontSize: 11.5, color: color.textMuted, textAlign: 'center' },
  statFooter:     { fontSize: 11.5, color: color.textMuted, textAlign: 'center', paddingBottom: space.md },
});

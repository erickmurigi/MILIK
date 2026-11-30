import { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, Stack } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import ListErrorState from '../../../../components/ui/ListErrorState';
import { fmtKES, fmtDate, apiError } from '../../../../utils/pmsFormat';

const AC = '#064E3B';

type Provider = {
  _id:           string;
  providerCode?: string;
  name:          string;
  category?:     string;
  contactPerson?:string;
  phone?:        string;
  email?:        string;
  isActive:      boolean;
};

type Line = {
  date:        string;
  ref:         string;
  type:        'invoice' | 'payment';
  description: string;
  invoiced:    number;
  paid:        number;
  balance:     number;
};

type Statement = {
  provider: Provider;
  lines:    Line[];
  summary:  { totalInvoiced: number; totalPaid: number; outstanding: number };
};

export default function ServiceProviderStatementScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [statement,  setStatement]  = useState<Statement | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);

  const load = useCallback((mode: 'initial' | 'refresh' = 'initial') => {
    if (mode === 'refresh') setRefreshing(true); else setLoading(true);
    api.get(`/service-providers/creditors/${id}/statement`)
      .then(({ data }) => { setStatement(data); setError(null); })
      .catch(err => setError(apiError(err, 'Could not load this creditor statement.')))
      .finally(() => { setLoading(false); setRefreshing(false); });
  }, [id]);

  useEffect(() => { load(); }, [load]);

  if (loading) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <Stack.Screen options={{ title: 'Creditor Statement' }} />
        <MilikLoader fullscreen />
      </SafeAreaView>
    );
  }

  if (!statement) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <Stack.Screen options={{ title: 'Creditor Statement' }} />
        <ListErrorState message={error ?? 'Service provider not found'} onRetry={() => load()} />
      </SafeAreaView>
    );
  }

  const { provider, lines, summary } = statement;

  return (
    <>
      <Stack.Screen options={{ title: provider.name }} />
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={AC} />}
        >
          <View style={styles.heroCard}>
            <View style={styles.heroTop}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.name}>{provider.name}</Text>
                <Text style={styles.meta}>
                  {[provider.providerCode, provider.category].filter(Boolean).join(' · ')}
                </Text>
              </View>
              {!provider.isActive ? (
                <View style={styles.inactiveBadge}><Text style={styles.inactiveBadgeTxt}>INACTIVE</Text></View>
              ) : null}
            </View>
            {(provider.contactPerson || provider.phone || provider.email) ? (
              <View style={styles.contactRow}>
                {provider.contactPerson ? <Text style={styles.contactTxt}>{provider.contactPerson}</Text> : null}
                {provider.phone ? <Text style={styles.contactTxt}>{provider.phone}</Text> : null}
                {provider.email ? <Text style={styles.contactTxt}>{provider.email}</Text> : null}
              </View>
            ) : null}
          </View>

          <View style={styles.summaryCard}>
            <View style={styles.summaryItem}>
              <Text style={styles.summaryLabel}>Invoiced</Text>
              <Text style={styles.summaryValue}>{fmtKES(summary.totalInvoiced)}</Text>
            </View>
            <View style={[styles.summaryItem, styles.summaryItemBorder]}>
              <Text style={styles.summaryLabel}>Paid</Text>
              <Text style={[styles.summaryValue, { color: '#16A34A' }]}>{fmtKES(summary.totalPaid)}</Text>
            </View>
            <View style={styles.summaryItem}>
              <Text style={styles.summaryLabel}>Outstanding</Text>
              <Text style={[styles.summaryValue, { color: summary.outstanding > 0.009 ? '#DC2626' : '#16A34A' }]}>
                {fmtKES(summary.outstanding)}
              </Text>
            </View>
          </View>

          <Text style={styles.sectionLabel}>TRANSACTIONS</Text>
          {lines.length === 0 ? (
            <View style={styles.emptyWrap}>
              <Ionicons name="receipt-outline" size={40} color="#CBD5E1" />
              <Text style={styles.emptyTxt}>No invoices or payments recorded yet</Text>
            </View>
          ) : (
            lines.map((l, i) => (
              <View key={`${l.ref}-${i}`} style={styles.lineCard}>
                <View style={styles.lineTop}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.lineRef}>{l.ref || '—'}</Text>
                    {l.description ? <Text style={styles.lineDesc} numberOfLines={2}>{l.description}</Text> : null}
                  </View>
                  <Text style={[styles.lineAmount, { color: l.type === 'invoice' ? '#DC2626' : '#16A34A' }]}>
                    {l.type === 'invoice' ? '+' : '−'} {fmtKES(l.type === 'invoice' ? l.invoiced : l.paid)}
                  </Text>
                </View>
                <View style={styles.lineBottom}>
                  <Text style={styles.lineDate}>{fmtDate(l.date)}</Text>
                  <Text style={styles.lineBalance}>Balance: {fmtKES(l.balance)}</Text>
                </View>
              </View>
            ))
          )}
        </ScrollView>
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  safe:   { flex: 1, backgroundColor: '#F0FDF4' },
  scroll: { padding: 16, gap: 12, paddingBottom: 40 },

  heroCard: {
    backgroundColor: '#fff', borderRadius: 18,
    borderWidth: 1, borderColor: '#E2E8F0', padding: 16, gap: 10,
  },
  heroTop: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  name:    { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  meta:    { fontSize: 12, color: '#94A3B8' },
  inactiveBadge:    { backgroundColor: '#F1F5F9', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
  inactiveBadgeTxt: { fontSize: 9, fontWeight: '800', color: '#64748B' },
  contactRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, borderTopWidth: 1, borderTopColor: '#F1F5F9', paddingTop: 10 },
  contactTxt: { fontSize: 12, color: '#475569' },

  summaryCard: {
    flexDirection: 'row', backgroundColor: '#fff', borderRadius: 14,
    borderWidth: 1, borderColor: '#E2E8F0', padding: 14,
  },
  summaryItem:       { flex: 1, alignItems: 'center', gap: 4 },
  summaryItemBorder: { borderLeftWidth: 1, borderRightWidth: 1, borderColor: '#F1F5F9' },
  summaryLabel: { fontSize: 11, color: '#94A3B8', fontWeight: '600' },
  summaryValue: { fontSize: 14, fontWeight: '800', color: '#0F172A' },

  sectionLabel: { fontSize: 10, fontWeight: '700', letterSpacing: 1, color: '#94A3B8', marginTop: 4 },

  emptyWrap: { alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 40 },
  emptyTxt:  { fontSize: 13, color: '#94A3B8', textAlign: 'center' },

  lineCard: {
    backgroundColor: '#fff', borderRadius: 12,
    borderWidth: 1, borderColor: '#E2E8F0', padding: 12, gap: 8,
  },
  lineTop:    { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  lineRef:    { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  lineDesc:   { fontSize: 12, color: '#64748B' },
  lineAmount: { fontSize: 13, fontWeight: '800' },
  lineBottom: { flexDirection: 'row', justifyContent: 'space-between' },
  lineDate:    { fontSize: 11, color: '#94A3B8' },
  lineBalance: { fontSize: 11, color: '#94A3B8', fontWeight: '600' },
});

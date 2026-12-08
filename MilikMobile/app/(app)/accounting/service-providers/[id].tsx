import { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, Linking } from 'react-native';
import { useLocalSearchParams, Stack } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SummaryHeader, Section, StatStrip, KeyValue, ListRow, RowSeparator, ErrorState, theme,
} from '../../../../components/milik';
import { fmtKES, fmtDate, apiError } from '../../../../utils/pmsFormat';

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
      <Screen>
        <Stack.Screen options={{ title: 'Creditor statement' }} />
        <MilikLoader fullscreen />
      </Screen>
    );
  }

  if (!statement) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Creditor statement' }} />
        <ErrorState message={error ?? 'Service provider not found.'} onRetry={() => load()} />
      </Screen>
    );
  }

  const { provider, lines, summary } = statement;
  const owed = summary.outstanding > 0.009;
  const dial = (url: string) => Linking.openURL(url).catch(() => {});

  return (
    <Screen>
      <Stack.Screen options={{ title: provider.name }} />
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
      >
        <SummaryHeader
          overline={provider.providerCode}
          title={provider.name}
          subtitle={provider.category || undefined}
          status={provider.isActive ? undefined : 'Inactive'}
          statusTone="neutral"
          amount={fmtKES(summary.outstanding)}
          amountCaption={owed ? 'outstanding' : 'nothing owed'}
        />

        <Section title="Account">
          <View style={styles.body}>
            <StatStrip items={[
              { label: 'Invoiced', value: fmtKES(summary.totalInvoiced) },
              { label: 'Paid', value: fmtKES(summary.totalPaid), tone: 'success' },
              { label: 'Outstanding', value: fmtKES(summary.outstanding), tone: owed ? 'danger' : 'success' },
            ]} />
          </View>
        </Section>

        {(provider.contactPerson || provider.phone || provider.email) ? (
          <Section title="Contact">
            <KeyValue label="Contact person" value={provider.contactPerson} />
            <KeyValue label="Phone" value={provider.phone} onPress={provider.phone ? () => dial(`tel:${provider.phone!.replace(/[^\d+]/g, '')}`) : undefined} />
            <KeyValue label="Email" value={provider.email} onPress={provider.email ? () => dial(`mailto:${provider.email}`) : undefined} last />
          </Section>
        ) : null}

        <Section title="Transactions" right={<Text style={styles.count}>{lines.length}</Text>} padded={false}>
          {lines.length === 0 ? (
            <Text style={styles.empty}>No invoices or payments recorded yet.</Text>
          ) : lines.map((l, i) => {
            const isInv = l.type === 'invoice';
            return (
              <View key={`${l.ref}-${i}`}>
                {i > 0 ? <RowSeparator /> : null}
                <ListRow
                  overline={fmtDate(l.date)}
                  title={l.ref || '—'}
                  subtitle={l.description || null}
                  meta={`Balance ${fmtKES(l.balance)}`}
                  amount={`${isInv ? '+' : '−'} ${fmtKES(isInv ? l.invoiced : l.paid)}`}
                  amountTone={isInv ? undefined : 'success'}
                  status={l.type}
                  statusLabel={isInv ? 'Invoice' : 'Payment'}
                  statusTone={isInv ? 'neutral' : 'success'}
                />
              </View>
            );
          })}
        </Section>
      </ScrollView>
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:   { paddingVertical: space.md },
  count:  { fontSize: 12, color: color.textMuted, fontVariant: ['tabular-nums'] },
  empty:  { fontSize: 13, color: color.textMuted, textAlign: 'center', paddingVertical: space.xl },
});

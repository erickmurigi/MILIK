import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, FlatList, ActivityIndicator, RefreshControl } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import { getPropertyChoices } from '../../../../services/lookups';
import MilikLoader from '../../../../components/ui/MilikLoader';
import DropdownFilter from '../../../../components/ui/DropdownFilter';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, FilterTabs, Segmented, StatusPill, Button, IconButton, RowSeparator, EmptyState, ErrorState, LoadingFooter, Fab,
  listStyles, theme,
  longList,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { usePmsList, useReloadOnFocus } from '../../../../hooks/usePmsList';
import { apiError, fmtDate, fmtKES, fmtMoney, fmtNumber } from '../../../../utils/pmsFormat';
import { milikAlert } from '../../../../components/milik/dialog';
import { useTerms, lower, currentTerms } from '../../../../utils/terms';
import { hasCompanyPermission } from '../../../../utils/permissions';
import { meterInvoiceDate, periodNotStarted, periodStart, scheduledBillDate } from '../../../../utils/meterBilling';
import { useSelector } from 'react-redux';
import type { RootState } from '../../../../redux/store';

// Field names follow the MeterReading model: unitsConsumed / rate (not consumption / ratePerUnit).
type MeterReading = {
  _id:             string;
  utilityType:     string;
  billingPeriod:   string;
  status:          string;   // draft | scheduled | billed | void
  readingDate:     string;
  scheduledFor?:   string;   // scheduled: the day it bills (its period start)
  previousReading: number;
  currentReading:  number;
  unitsConsumed:   number;
  rate:            number;
  amount:          number;
  isMeterReset?:   boolean;
  tenant?:         { name?: string } | null;
  unit?:           { unitNumber?: string } | null;
  property?:       { propertyName?: string } | null;
  billedInvoice?:  { invoiceNumber?: string; status?: string } | null;
};

const STATUS_TONE: Record<string, Tone> = {
  draft:  'warning',
  scheduled: 'info',
  billed: 'success',
  void:   'neutral',
};

const UTILITY_ICONS: Record<string, string> = {
  water:       'water-outline',
  electricity: 'flash-outline',
  gas:         'flame-outline',
};

const FILTER_TABS = ['all', 'draft', 'scheduled', 'billed', 'void'] as const;
type FilterTab = typeof FILTER_TABS[number];

const UTILITY_TABS = ['all', 'water', 'electricity', 'gas'] as const;
type UtilityTab = typeof UTILITY_TABS[number];

const cap = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);
const STATUS_ITEMS = FILTER_TABS.map(f => ({ key: f, label: cap(f) }));
const UTILITY_ITEMS = UTILITY_TABS.map(u => ({ key: u, label: u === 'all' ? 'All' : cap(u) }));

export default function MetersScreen() {
  const T = useTerms();
  const router = useRouter();
  const [filter,    setFilter]    = useState<FilterTab>('draft');
  const [utility,   setUtility]   = useState<UtilityTab>('all');
  const [busyId,    setBusyId]    = useState<string | null>(null);
  const { user, company } = useSelector((st: RootState) => st.auth);
  // Bill a scheduled reading before its period starts.
  const canBillEarly = hasCompanyPermission(user, company, 'meterReadings', 'billEarly', 'propertyManagement');

  const [properties, setProperties] = useState<{ key: string; label: string }[]>([]);
  const [propId,     setPropId]     = useState('');

  useEffect(() => {
    getPropertyChoices()
      .then((rows) =>
        setProperties(
          rows.map((p: { _id: string; propertyName?: string }) => ({ key: p._id, label: p.propertyName ?? '' }))
        )
      )
      .catch(() => {});
  }, []);
  const propertyOptions = useMemo(() => [{ key: '', label: 'All properties' }, ...properties], [properties]);

  const list = usePmsList<MeterReading>({
    path: '/meter-readings',
    params: {
      status:      filter === 'all' ? undefined : filter,
      property:    propId || undefined,
      utilityType: utility === 'all' ? undefined : utility,
    },
    parse: d => ({ rows: d?.data ?? [], pages: d?.pages, total: d?.total }),
  });
  useReloadOnFocus(list.reload);

  // billNow: a scheduled reading billed before its period starts (needs meterReadings.billEarly).
  const handleBill = useCallback((item: MeterReading, billNow = false) => {
    const willSchedule = !billNow && periodNotStarted(item.billingPeriod);
    const who = item.tenant?.name ?? "the unit's active tenant";
    const [title, message, action] = billNow
      ? ['Bill now', `Bill ${fmtKES(item.amount)} to ${who} now instead of waiting for ${fmtDate(scheduledBillDate(item))}?\n\nThe invoice is still dated the first day of its period.`, 'Bill now']
      : willSchedule
        ? ['Schedule bill', `The ${item.billingPeriod} period has not started yet. This reading will bill ${fmtKES(item.amount)} to ${who} automatically on ${fmtDate(periodStart(item.billingPeriod))}.`, 'Schedule']
        : ['Generate utility invoice', `Bill ${fmtKES(item.amount)} to ${who} for ${item.utilityType} · ${item.billingPeriod}?\n\nThis posts a utility invoice to the tenant's account.`, 'Generate'];
    milikAlert(
      title,
      message,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: action,
          onPress: async () => {
            setBusyId(item._id);
            try {
              // Same payload as the web: the reading date if it is inside the period, else the period start.
              const invoiceDate = meterInvoiceDate(item);
              const { data } = await api.post(`/meter-readings/${item._id}/bill`, {
                invoiceDate,
                dueDate: invoiceDate,
                ...(billNow ? { billNow: true } : {}),
              });
              const no = data?.invoice?.invoiceNumber;
              if (data?.scheduled) {
                milikAlert('Scheduled', data?.message || `Bills on ${fmtDate(scheduledBillDate(data?.data ?? item))}.`);
              } else {
                milikAlert('Invoice generated', no ? `${currentTerms().utility} ${lower(currentTerms().invoice)} ${no} created.` : `${currentTerms().utility} ${lower(currentTerms().invoice)} created.`);
              }
              list.reload();
            } catch (err) {
              milikAlert('Not done', apiError(err, 'Failed to generate invoice.'));
              list.reload();
            } finally { setBusyId(null); }
          },
        },
      ],
    );
  }, [list]);

  const handleUnschedule = useCallback((item: MeterReading) => {
    milikAlert('Unschedule', 'Take this reading off the billing schedule? It goes back to draft and will not bill on its own.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Unschedule',
        onPress: async () => {
          setBusyId(item._id);
          try {
            await api.post(`/meter-readings/${item._id}/unschedule`);
            list.reload();
          } catch (err) {
            milikAlert('Not done', apiError(err, 'Failed to unschedule reading.'));
          } finally { setBusyId(null); }
        },
      },
    ]);
  }, [list]);

  const handleVoid = useCallback((item: MeterReading) => {
    milikAlert('Void reading', `Void this ${item.utilityType} reading for ${item.billingPeriod}? It will no longer count as the previous reading or block a new one for the period.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Void', style: 'destructive',
        onPress: async () => {
          setBusyId(item._id);
          try {
            await api.patch(`/meter-readings/${item._id}/void`, {});
            list.reload();
          } catch (err) {
            milikAlert('Not done', apiError(err, 'Failed to void reading.'));
          } finally { setBusyId(null); }
        },
      },
    ]);
  }, [list]);

  const handleDelete = useCallback((item: MeterReading) => {
    milikAlert('Delete reading', `Delete this ${item.status} reading (${item.utilityType} · ${item.billingPeriod})? This cannot be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => {
          setBusyId(item._id);
          try {
            await api.delete(`/meter-readings/${item._id}`);
            list.reload();
          } catch (err) {
            milikAlert('Not done', apiError(err, 'Failed to delete reading.'));
          } finally { setBusyId(null); }
        },
      },
    ]);
  }, [list]);

  const renderItem = ({ item }: { item: MeterReading }) => {
    const iconName = UTILITY_ICONS[item.utilityType?.toLowerCase()] ?? 'speedometer-outline';
    const propName = item.property?.propertyName ?? '';
    const busy     = busyId === item._id;
    const draft    = item.status === 'draft';
    const scheduled = item.status === 'scheduled';
    const statusLabel = scheduled
      ? `Scheduled · bills ${fmtDate(scheduledBillDate(item))}`
      : cap(item.status ?? '');

    return (
      <View style={styles.item}>
        <View style={styles.row}>
          <View style={styles.utilIcon}>
            <Ionicons name={iconName as any} size={18} color={theme.color.primary} />
          </View>
          <View style={styles.rowMain}>
            <Text style={styles.overline} numberOfLines={1}>
              {cap(item.utilityType ?? T.utility)} · {item.billingPeriod ?? ''}
            </Text>
            <Text style={styles.title} numberOfLines={1}>{item.tenant?.name ?? 'No tenant linked'}</Text>
            <Text style={styles.sub} numberOfLines={1}>
              {[item.unit?.unitNumber, propName].filter(Boolean).join(' · ')}
            </Text>
          </View>
          <View style={styles.rowRight}>
            <Text style={styles.amount}>{fmtKES(item.amount)}</Text>
            <StatusPill size="sm" label={statusLabel} tone={STATUS_TONE[item.status] ?? 'warning'} />
          </View>
        </View>

        <View style={styles.readings}>
          <Text style={styles.reading}>
            <Text style={styles.readingLabel}>Prev </Text>{fmtNumber(item.previousReading)}
            <Text style={styles.readingLabel}>{'  →  '}Curr </Text>{fmtNumber(item.currentReading)}
          </Text>
          <Text style={styles.reading}>
            <Text style={styles.readingLabel}>Usage </Text><Text style={styles.usage}>{fmtNumber(item.unitsConsumed)}</Text>
            <Text style={styles.readingLabel}>{'  ·  '}Rate </Text>{fmtMoney(item.rate)}
          </Text>
        </View>

        <View style={styles.footer}>
          <Text style={styles.meta} numberOfLines={1}>
            {[
              fmtDate(item.readingDate),
              item.status === 'billed' && item.billedInvoice?.invoiceNumber ? `Invoice ${item.billedInvoice.invoiceNumber}` : null,
              item.isMeterReset ? `${T.meter} reset` : null,
            ].filter(Boolean).join(' · ')}
          </Text>
          {busy ? (
            <ActivityIndicator size="small" color={theme.color.primary} />
          ) : (
            <View style={styles.footerBtns}>
              {draft || scheduled || item.status === 'void' ? (
                <IconButton icon="trash-outline" label="Delete reading" tone="danger" onPress={() => { if (!busyId) handleDelete(item); }} />
              ) : null}
              {draft ? (
                <Button title="Void" variant="outline" compact disabled={!!busyId} onPress={() => handleVoid(item)} />
              ) : null}
              {draft ? (
                <Button title="Generate bill" icon="receipt-outline" compact disabled={!!busyId} onPress={() => handleBill(item)} />
              ) : null}
              {scheduled ? (
                <Button title="Unschedule" variant="outline" compact disabled={!!busyId} onPress={() => handleUnschedule(item)} />
              ) : null}
              {scheduled && canBillEarly ? (
                <Button title="Bill now" icon="receipt-outline" compact disabled={!!busyId} onPress={() => handleBill(item, true)} />
              ) : null}
            </View>
          )}
        </View>
      </View>
    );
  };

  const filtered = !!(propId || utility !== 'all' || filter !== 'draft');

  return (
    <Screen>
      <View style={styles.toolbar}>
        <DropdownFilter title={T.property} value={propId} options={propertyOptions} onChange={setPropId} style={styles.propFilter} />
      </View>
      <FilterTabs items={STATUS_ITEMS} value={filter} onChange={k => setFilter(k as FilterTab)} />
      <Segmented items={UTILITY_ITEMS} value={utility} onChange={k => setUtility(k as UtilityTab)} icon="speedometer-outline" />

      {list.loading ? (
        <MilikLoader fullscreen />
      ) : list.error && list.items.length === 0 ? (
        <ErrorState message={list.error} onRetry={list.retry} />
      ) : (
        <FlatList
          data={list.items}
          keyExtractor={item => item._id}
          renderItem={renderItem}
          extraData={busyId}
          ItemSeparatorComponent={RowSeparator}
          contentContainerStyle={listStyles.content}
          refreshControl={
            <RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />
          }
          {...longList}
          onEndReached={list.loadMore}
          onEndReachedThreshold={0.3}
          ListHeaderComponent={list.error ? <ErrorBanner message={list.error} onRetry={list.reload} /> : null}
          ListEmptyComponent={
            <EmptyState
              icon="speedometer-outline"
              title={filter === 'draft' ? 'No draft readings' : 'No meter readings'}
              message={filter === 'draft' ? 'No draft readings waiting to be billed.' : filtered ? 'Nothing matches these filters.' : 'Readings you record will appear here.'}
            />
          }
          ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
        />
      )}

      <Fab label="New reading" onPress={() => router.push('/pms/meters/new' as any)} />
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  toolbar:    { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.xs, backgroundColor: color.surface },
  propFilter: { height: 40 },

  item:     { backgroundColor: color.surface, paddingHorizontal: space.lg, paddingVertical: 11, gap: space.sm },
  row:      { flexDirection: 'row', alignItems: 'center', gap: space.md },
  utilIcon: { width: 34, height: 34, borderRadius: theme.radius.md, backgroundColor: color.primaryTint, alignItems: 'center', justifyContent: 'center' },
  rowMain:  { flex: 1, minWidth: 0, gap: 1 },
  overline: { fontSize: 10.5, fontWeight: '700', color: color.textFaint, letterSpacing: 0.4 },
  title:    { fontSize: 14.5, fontWeight: '600', color: color.text },
  sub:      { fontSize: 12.5, color: color.textMuted },
  rowRight: { alignItems: 'flex-end', gap: 5 },
  amount:   { fontSize: 14.5, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'] },

  readings:     { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: space.sm, paddingLeft: 34 + space.md },
  reading:      { fontSize: 12.5, fontWeight: '600', color: color.text, fontVariant: ['tabular-nums'] },
  readingLabel: { fontWeight: '400', color: color.textMuted },
  usage:        { fontWeight: '800', color: color.primary },

  footer:     { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, paddingLeft: 34 + space.md, minHeight: 36 },
  meta:       { flex: 1, fontSize: 11.5, color: color.textFaint },
  footerBtns: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
});

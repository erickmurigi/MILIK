import { useCallback, useState } from 'react';
import { View, Text, StyleSheet, FlatList, Pressable, RefreshControl } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useLocalSearchParams } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SearchBar, FilterTabs, Segmented, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, Fab, listStyles, theme,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { usePagedList, useDebounced, Page } from '../../../../hooks/usePagedList';
import { fmtMoney, fmtDate } from '../../../../utils/pmsFormat';
import {
  Period, periodRange, invoiceStatusOf,
  INVOICE_STATUS_LABEL, invoiceCategoryLabel, rowsOf,
} from '../../../../utils/pmsBilling';

type Invoice = {
  _id:             string;
  invoiceNumber?:  string;
  invoiceDate?:    string;
  bookingDate?:    string;
  dueDate?:        string;
  createdAt?:      string;
  category?:       string;
  metadata?:       { billItemKey?: string; billItemLabel?: string } | null;
  amount:          number;
  adjustedAmount?: number;
  appliedAmount?:  number;
  outstanding?:    number;
  status?:         string;
  computedStatus?: string;
  ledgerMode?:     string;
  description?:    string;
  tenant?:         { _id?: string; name?: string } | string | null;
  unit?:           { unitNumber?: string } | null;
  property?:       { propertyName?: string; name?: string } | null;
};

// Server filters: ACTIVE = everything not cancelled/reversed, Issued = pending + partially_paid,
// paid / reversed = stored status. (Status values are lowercase on the server.)
type StatusFilter = 'ACTIVE' | 'Issued' | 'paid' | 'reversed';

const STATUS_TONE: Record<string, Tone> = {
  pending:        'danger',
  partially_paid: 'warning',
  paid:           'success',
  cancelled:      'neutral',
  reversed:       'neutral',
};

const STATUS_TABS: { key: StatusFilter; label: string }[] = [
  { key: 'ACTIVE',   label: 'All'      },
  { key: 'Issued',   label: 'Unpaid'   },
  { key: 'paid',     label: 'Paid'     },
  { key: 'reversed', label: 'Reversed' },
];

const PERIOD_TABS: { key: Period; label: string }[] = [
  { key: '1M',  label: '1 mo'      },
  { key: '3M',  label: '3 mo'      },
  { key: '6M',  label: '6 mo'      },
  { key: '1Y',  label: 'This year' },
  { key: 'All', label: 'All'       },
];

const LIMIT = 30;

export default function InvoicesScreen() {
  const router = useRouter();
  const { tenant: tenantParam, tenantName: tenantNameParam, status: statusParam } =
    useLocalSearchParams<{ tenant?: string; tenantName?: string; status?: string }>();

  const [tenantId, setTenantId] = useState(tenantParam ?? '');
  const [search,   setSearch]   = useState('');
  const [filter,   setFilter]   = useState<StatusFilter>(statusParam === 'Issued' ? 'Issued' : 'ACTIVE');
  const [period,   setPeriod]   = useState<Period>('All');
  const q = useDebounced(search.trim(), 400);

  const fetchPage = useCallback(async (page: number): Promise<Page<Invoice>> => {
    const params: Record<string, string | number> = {
      page, limit: LIMIT, paginate: 'true', includeSnapshots: 'true', status: filter,
    };
    if (tenantId) params.tenant = tenantId;
    const { from, to } = periodRange(period);
    if (from) params.fromDate = from;
    if (to)   params.toDate   = to;
    // The API searches by invoice number OR tenant name (not both): numbers contain digits, names rarely do.
    if (q) params.search = q; // invoice no., description, tenant (name, code, phone), unit or property

    const { data } = await api.get('/tenant-invoices', { params });
    let items = rowsOf<Invoice>(data);
    // With snapshots on, the server also appends the tenant's outstanding standalone debit notes
    // (not real invoices, no detail record). Only show them when browsing one tenant's open items.
    const showNotes = !!tenantId && (filter === 'ACTIVE' || filter === 'Issued');
    if (!showNotes) items = items.filter(i => i.ledgerMode !== 'invoice_note');
    const totalPages = Number(data?.pagination?.totalPages ?? 1);
    return { items, hasMore: page < totalPages };
  }, [filter, period, q, tenantId]);

  const { items: invoices, loading, refreshing, loadingMore, error, refresh, retry, loadMore } =
    usePagedList<Invoice>(fetchPage, `${filter}|${period}|${q}|${tenantId}`);

  const renderItem = ({ item }: { item: Invoice }) => {
    const st        = invoiceStatusOf(item);
    const catLabel  = invoiceCategoryLabel(item.category, item.metadata);
    const tenantObj = item.tenant && typeof item.tenant === 'object' ? item.tenant : null;
    const tenantName = tenantObj?.name || 'Unknown tenant';
    const propName  = item.property?.propertyName ?? item.property?.name ?? '';
    const isVoided  = st === 'reversed' || st === 'cancelled';
    const total     = Number(item.adjustedAmount ?? item.amount ?? 0);
    const due       = Number(item.outstanding ?? 0);
    const docDate   = item.bookingDate || item.invoiceDate || item.createdAt;

    const openDetail = () => router.push({
      pathname: '/pms/invoices/[id]' as any,
      params: {
        id:            item._id,
        tenantId:      tenantObj?._id ?? (typeof item.tenant === 'string' ? item.tenant : ''),
        invoiceNumber: item.invoiceNumber ?? '',
        status:        st,
        category:      item.category ?? '',
        amount:        String(total),
        outstanding:   item.outstanding != null ? String(due) : '',
        invoiceDate:   item.invoiceDate ?? '',
        dueDate:       item.dueDate ?? '',
        description:   item.description ?? '',
        tenantName,
        unit:          item.unit?.unitNumber ? `Unit ${item.unit.unitNumber}` : '',
        property:      propName,
      },
    });

    return (
      <ListRow
        overline={item.invoiceNumber || '—'}
        title={tenantName}
        subtitle={[item.unit?.unitNumber, propName, catLabel].filter(Boolean).join(' · ')}
        meta={[fmtDate(docDate), !isVoided && due > 0.009 ? `Balance ${fmtMoney(due)}` : null, item.description].filter(Boolean).join(' · ')}
        amount={`KES ${fmtMoney(total)}`}
        amountTone={isVoided ? 'neutral' : undefined}
        statusLabel={INVOICE_STATUS_LABEL[st] ?? st}
        statusTone={STATUS_TONE[st] ?? 'danger'}
        onPress={openDetail}
      />
    );
  };

  const filtered = !!(q || filter !== 'ACTIVE' || period !== 'All' || tenantId);

  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Invoice no., tenant, unit or property" />

      {/* Single-tenant scope (coming from a tenant profile) */}
      {tenantId ? (
        <View style={styles.scopeBar}>
          <Ionicons name="person-outline" size={14} color={theme.color.primary} />
          <Text style={styles.scopeText} numberOfLines={1}>{tenantNameParam || 'Selected tenant'}</Text>
          <Pressable onPress={() => setTenantId('')} hitSlop={10} accessibilityLabel="Show all tenants">
            <Ionicons name="close-circle" size={17} color={theme.color.textFaint} />
          </Pressable>
        </View>
      ) : null}

      <FilterTabs items={STATUS_TABS} value={filter} onChange={k => setFilter(k as StatusFilter)} />
      <Segmented items={PERIOD_TABS} value={period} onChange={setPeriod} icon="calendar-outline" />

      {loading ? (
        <MilikLoader fullscreen />
      ) : (
        <FlatList
          data={invoices}
          keyExtractor={item => item._id}
          renderItem={renderItem}
          ItemSeparatorComponent={RowSeparator}
          contentContainerStyle={listStyles.content}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.color.primary} />}
          onEndReached={loadMore}
          onEndReachedThreshold={0.3}
          ListEmptyComponent={
            error
              ? <ErrorState message={error} onRetry={retry} />
              : <EmptyState icon="receipt-outline" title="No invoices found" message={filtered ? 'Nothing matches this search or filter.' : 'Invoices you book will appear here.'} />
          }
          ListFooterComponent={<LoadingFooter visible={loadingMore} />}
        />
      )}

      <Fab
        label="Book invoice"
        onPress={() => router.push((tenantId ? `/pms/invoices/new?tenant=${tenantId}` : '/pms/invoices/new') as any)}
      />
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scopeBar: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm,
    paddingHorizontal: space.lg, paddingVertical: space.sm, backgroundColor: color.surface,
  },
  scopeText: { flex: 1, fontSize: 13, fontWeight: '600', color: color.primary },
});

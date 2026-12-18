import { useMemo, useState, useCallback } from 'react';
import { View, Text, StyleSheet, FlatList, RefreshControl } from 'react-native';
import MilikLoader from '../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../components/ui/PmsStates';
import {
  Screen, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, Button, listStyles, theme,
  longList,
} from '../../../components/milik';
import type { Tone } from '../../../components/milik';
import { usePmsList, useReloadOnFocus } from '../../../hooks/usePmsList';
import { fmtDate, fmtKES, apiError } from '../../../utils/pmsFormat';
import { pageOf, refName } from '../../../utils/sales';
import { sharePdf, printPdf } from '../../../utils/pdfActions';
import { milikAlert } from '../../../components/milik/dialog';

type Commission = {
  _id: string;
  commissionNumber?: string;
  commissionAmount: number;
  netAmount?: number;
  status: string;
  createdAt?: string;
  agent?: { fullName?: string };
  deal?: { dealNumber?: string };
  listing?: { title?: string; listingNumber?: string };
};

const TABS = [
  { key: 'pending,approved', label: 'Due'      },
  { key: 'pending',          label: 'Pending'  },
  { key: 'approved',         label: 'Approved' },
  { key: 'paid',             label: 'Paid'     },
] as const;

const STATUS_STYLE: Record<string, { tone: Tone; label: string }> = {
  pending:   { tone: 'warning', label: 'Pending'   },
  approved:  { tone: 'info',    label: 'Approved'  },
  paid:      { tone: 'success', label: 'Paid'      },
  cancelled: { tone: 'neutral', label: 'Cancelled' },
  reversed:  { tone: 'danger',  label: 'Reversed'  },
};

const parse = (data: any) => pageOf<Commission>(data);

export default function CommissionsDueScreen() {
  const [statusFilter, setStatusFilter] = useState<string>(TABS[0].key);

  const listParams = useMemo(() => ({ status: statusFilter || undefined }), [statusFilter]);
  const list = usePmsList<Commission>({ path: '/sale/commissions', params: listParams, limit: 30, parse });
  useReloadOnFocus(list.reload);

  const totalDue = list.items.reduce((s, c) => s + Number(c.commissionAmount || 0), 0);

  const [pdfBusy, setPdfBusy] = useState<'share' | 'print' | null>(null);
  const onShare = useCallback(async () => {
    if (pdfBusy) return;
    setPdfBusy('share');
    try { await sharePdf('/sale/reports/pdf/commissions', 'commissions.pdf'); }
    catch (err) { milikAlert('Could not share report', apiError(err, 'Failed to prepare the PDF.')); }
    finally { setPdfBusy(null); }
  }, [pdfBusy]);
  const onPrint = useCallback(async () => {
    if (pdfBusy) return;
    setPdfBusy('print');
    try { await printPdf('/sale/reports/pdf/commissions', 'commissions.pdf'); }
    catch (err) { milikAlert('Could not print report', apiError(err, 'Failed to prepare the PDF.')); }
    finally { setPdfBusy(null); }
  }, [pdfBusy]);

  const renderItem = useCallback(({ item }: { item: Commission }) => {
    const st = STATUS_STYLE[item.status] ?? STATUS_STYLE.pending;
    const agent = refName(item.agent, 'fullName') || 'Unassigned';
    return (
      <ListRow
        overline={item.commissionNumber}
        title={item.deal?.dealNumber ? `${agent} · ${item.deal.dealNumber}` : agent}
        subtitle={refName(item.listing, 'title', 'listingNumber') || null}
        meta={item.createdAt ? fmtDate(item.createdAt) : null}
        amount={fmtKES(item.commissionAmount)}
        statusLabel={st.label}
        statusTone={st.tone}
      />
    );
  }, []);

  return (
    <Screen>
      <FilterTabs items={TABS.map(t => ({ key: t.key as string, label: t.label }))} value={statusFilter} onChange={setStatusFilter} />

      {list.loading ? <MilikLoader fullscreen /> : (
        <>
          {list.error && list.items.length > 0 ? <ErrorBanner message={list.error} onRetry={list.retry} /> : null}
          <FlatList
            data={list.items}
            keyExtractor={c => c._id}
            renderItem={renderItem}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.contentNoFab}
            refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={list.loadMore}
            onEndReachedThreshold={0.3}
            ListHeaderComponent={
              <View style={styles.head}>
                <Text style={styles.headTxt}>
                  {list.total > 0 ? `${list.total} commission${list.total === 1 ? '' : 's'} · ${fmtKES(totalDue)} shown` : ' '}
                </Text>
                <Button title={pdfBusy === 'share' ? 'Preparing…' : 'Share'} icon="share-outline" variant="outline" compact disabled={!!pdfBusy} onPress={onShare} />
                <Button title={pdfBusy === 'print' ? 'Preparing…' : 'Print'} icon="print-outline" variant="outline" compact disabled={!!pdfBusy} onPress={onPrint} />
              </View>
            }
            ListEmptyComponent={
              list.error ? <ErrorState message={list.error} onRetry={list.retry} /> : (
                <EmptyState icon="ribbon-outline" title={`No ${TABS.find(t => t.key === statusFilter)?.label.toLowerCase()} commissions`} />
              )
            }
            ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
          />
        </>
      )}
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  head:    { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.divider },
  headTxt: { flex: 1, fontSize: 12, color: color.textMuted, fontVariant: ['tabular-nums'] },
});

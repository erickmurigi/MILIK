import { Children, Fragment, ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, RefreshControl } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import api from '../../../services/api';
import MilikLoader from '../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../components/ui/PmsStates';
import {
  Screen, Section, StatStrip, ListRow, RowSeparator, KeyValue, Button, EmptyState, ErrorState, theme,
} from '../../../components/milik';
import { useReloadOnFocus } from '../../../hooks/usePmsList';
import { useSaleSettings } from '../../../hooks/useSaleSettings';
import { fmtDate, fmtKES, apiError } from '../../../utils/pmsFormat';
import { DEAL_STATUS_STYLE, humanize, refName, saleError } from '../../../utils/sales';
import { sharePdf, printPdf } from '../../../utils/pdfActions';
import { milikAlert } from '../../../components/milik/dialog';

type Icon = React.ComponentProps<typeof Ionicons>['name'];

type RecentDeal = {
  _id: string; dealNumber?: string; status: string; agreedPrice?: number;
  listing?: { title?: string; listingNumber?: string }; buyer?: { fullName?: string };
};
type RecentListing = {
  _id: string; listingNumber?: string; title?: string; status?: string; askingPrice?: number; propertyType?: string;
};
type Dash = {
  listings?:    { available?: number; reserved?: number; underContract?: number; sold?: number; total?: number };
  deals?:       { active?: number; closed?: number; cancelled?: number; activeValue?: number; closedValue?: number };
  payments?:    { totalCollected?: number; count?: number };
  commissions?: { pending?: number; approved?: number; paid?: number };
  leads?:       { active?: number; overdue?: number; total?: number; converted?: number };
  recentDeals?:    RecentDeal[];
  recentListings?: RecentListing[];
};
type Overdue = {
  _id: string; dealId?: string; dealNumber?: string; buyerName?: string; unit?: string;
  dueDate?: string; daysLate?: number; amount?: number;
};

const n = (v: unknown) => Number(v || 0);

/** Rows inside a Section, divided by hairlines. */
function Rows({ children }: { children: ReactNode }) {
  const items = Children.toArray(children);
  return <>{items.map((c, i) => <Fragment key={i}>{i > 0 ? <RowSeparator /> : null}{c}</Fragment>)}</>;
}

const SeeAll = ({ onPress }: { onPress: () => void }) => (
  <Pressable hitSlop={10} onPress={onPress} accessibilityRole="link"><Text style={styles.link}>View all</Text></Pressable>
);

export default function SalesDashboardScreen() {
  const router = useRouter();
  const { terms: T } = useSaleSettings();

  const [dash,       setDash]       = useState<Dash | null>(null);
  const [receivable, setReceivable] = useState<{ balance: number; overdue: number; deals: number } | null>(null);
  const [overdue,    setOverdue]    = useState<{ count: number; amount: number; rows: Overdue[] } | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const reqRef = useRef(0);

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent') => {
    const id = ++reqRef.current;
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    // The dashboard is the page; receivables / overdue need the "reports" permission, so they may be refused on their own.
    const main = api.get('/sale/reports/dashboard').then((res) => {
      if (id === reqRef.current) { setDash(res.data ?? {}); setError(null); setLoading(false); }
    });
    const [d, r, o] = await Promise.allSettled([
      main,
      api.get('/sale/reports/receivables', { params: { limit: 1 } }),
      api.get('/sale/reports/overdue-installments', { params: { limit: 5 } }),
    ]);
    if (id !== reqRef.current) return;

    if (d.status === 'rejected') setError(saleError(d.reason, 'Could not load the sales dashboard.'));
    setReceivable(r.status === 'fulfilled' && r.value.data?.totals
      ? { balance: n(r.value.data.totals.balance), overdue: n(r.value.data.totals.overdue), deals: n(r.value.data.totals.deals) }
      : null);
    setOverdue(o.status === 'fulfilled' && o.value.data?.totals
      ? { count: n(o.value.data.totals.count), amount: n(o.value.data.totals.amount), rows: Array.isArray(o.value.data.data) ? o.value.data.data : [] }
      : null);
    setLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => { load('initial'); }, [load]);
  useReloadOnFocus(useCallback(() => { load('silent'); }, [load]));

  const go = (path: string) => router.push(path as any);

  const [pdfBusy, setPdfBusy] = useState<'share' | 'print' | null>(null);
  const onSharePdf = useCallback(async () => {
    if (pdfBusy) return;
    setPdfBusy('share');
    try { await sharePdf('/sale/reports/pdf/receivables', 'receivables-aging.pdf'); }
    catch (err) { milikAlert('Could not share report', apiError(err, 'Failed to prepare the PDF.')); }
    finally { setPdfBusy(null); }
  }, [pdfBusy]);
  const onPrintPdf = useCallback(async () => {
    if (pdfBusy) return;
    setPdfBusy('print');
    try { await printPdf('/sale/reports/pdf/receivables', 'receivables-aging.pdf'); }
    catch (err) { milikAlert('Could not print report', apiError(err, 'Failed to prepare the PDF.')); }
    finally { setPdfBusy(null); }
  }, [pdfBusy]);

  if (loading && !dash) return <MilikLoader fullscreen />;
  if (!dash) {
    return <Screen><ErrorState message={error || 'Could not load the sales dashboard.'} onRetry={() => load('initial')} /></Screen>;
  }

  const listings = dash.listings ?? {};
  const deals    = dash.deals ?? {};
  const leads    = dash.leads ?? {};
  const commissionsDue = n(dash.commissions?.pending) + n(dash.commissions?.approved);

  const stats: { label: string; value: string; sub?: string; icon: Icon; alert?: boolean; to: string }[] = [
    { label: `Available ${T.saleListings.toLowerCase()}`, value: String(n(listings.available)), sub: 'Ready to sell',
      icon: 'home-outline', to: '/sales/listings?status=available' },
    { label: `Active ${T.saleDeals.toLowerCase()}`, value: String(n(deals.active)), sub: fmtKES(deals.activeValue),
      icon: 'briefcase-outline', to: '/sales/deals?status=active' },
    { label: `Active ${T.saleLeads.toLowerCase()}`, value: String(n(leads.active)), sub: `${n(leads.total)} in total`,
      icon: 'people-outline', to: '/sales/leads' },
    { label: 'Follow-ups overdue', value: String(n(leads.overdue)), sub: `${T.saleLeads} to call back`,
      icon: 'alarm-outline', alert: n(leads.overdue) > 0, to: '/sales/leads?overdue=1' },
    { label: 'Overdue instalments', value: overdue ? String(overdue.count) : '—', sub: overdue ? fmtKES(overdue.amount) : 'Not available',
      icon: 'alert-circle-outline', alert: !!overdue && overdue.count > 0, to: '/sales/overdue-instalments' },
    { label: 'Commissions due', value: fmtKES(commissionsDue), sub: 'Pending payout',
      icon: 'ribbon-outline', to: '/sales/commissions' },
  ];

  const portfolio: { label: string; value: number; to: string }[] = [
    { label: 'Available',                  value: n(listings.available),     to: '/sales/listings?status=available' },
    { label: 'Reserved',                   value: n(listings.reserved),      to: '/sales/listings?status=reserved' },
    { label: 'Under contract',             value: n(listings.underContract), to: '/sales/listings?status=under_contract' },
    { label: 'Sold',                       value: n(listings.sold),          to: '/sales/listings?status=sold' },
    { label: `${T.saleDeals} closed`,      value: n(deals.closed),           to: '/sales/deals?status=closed' },
  ];

  const quick: { label: string; icon: Icon; route: string }[] = [
    { label: T.saleLeads,    icon: 'people-outline',    route: '/sales/leads'    },
    { label: T.saleOffers,   icon: 'pricetag-outline',  route: '/sales/offers'   },
    { label: T.saleDeals,    icon: 'briefcase-outline', route: '/sales/deals'    },
    { label: T.saleListings, icon: 'home-outline',      route: '/sales/listings' },
    { label: T.saleBuyers,   icon: 'person-outline',    route: '/sales/buyers'   },
    { label: T.saleAgents,   icon: 'ribbon-outline',    route: '/sales/agents'   },
    { label: 'Reports',      icon: 'bar-chart-outline', route: '/sales/reports'  },
  ];

  const recentDeals    = dash.recentDeals ?? [];
  const recentListings = dash.recentListings ?? [];

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
      >
        {error ? <ErrorBanner message={error} onRetry={() => load('initial')} /> : null}

        {/* Collections */}
        <Section title="Collections" padded={false}>
          <View style={styles.collected}>
            <Text style={theme.type.amount} numberOfLines={1} adjustsFontSizeToFit>{fmtKES(dash.payments?.totalCollected)}</Text>
            <Text style={styles.collectedSub}>Total collected · {n(dash.payments?.count)} payments</Text>
          </View>
          <StatStrip items={[
            { label: 'Still owed', value: receivable ? fmtKES(receivable.balance) : '—' },
            { label: 'Overdue', value: receivable ? fmtKES(receivable.overdue) : '—', tone: receivable && receivable.overdue > 0 ? 'danger' : undefined },
          ]} />
          {receivable ? (
            <View style={styles.pdfRow}>
              <Button compact flex variant="outline" icon="share-outline" title={pdfBusy === 'share' ? 'Preparing…' : 'Share receivables PDF'} disabled={!!pdfBusy} onPress={onSharePdf} />
              <Button compact variant="outline" icon="print-outline" title={pdfBusy === 'print' ? 'Preparing…' : 'Print'} disabled={!!pdfBusy} onPress={onPrintPdf} />
            </View>
          ) : null}
        </Section>

        {/* Figures */}
        <Section title="At a glance" padded={false}>
          <Rows>
            {stats.map(st => (
              <ListRow
                key={st.label}
                leadingIcon={st.icon}
                title={st.label}
                subtitle={st.sub}
                amount={st.value}
                amountTone={st.alert ? 'danger' : undefined}
                chevron
                onPress={() => go(st.to)}
              />
            ))}
          </Rows>
        </Section>

        {/* Portfolio */}
        <Section title="Portfolio">
          {portfolio.map((p, i) => (
            <KeyValue key={p.label} label={p.label} value={String(p.value)} onPress={() => go(p.to)} last={i === portfolio.length - 1} />
          ))}
        </Section>

        {/* Overdue instalments */}
        {overdue && overdue.count > 0 ? (
          <Section title={`Overdue instalments · ${overdue.count}`} padded={false} right={<SeeAll onPress={() => go('/sales/overdue-instalments')} />}>
            <Rows>
              {overdue.rows.map(o => (
                <ListRow
                  key={o._id}
                  title={`${o.dealNumber || '—'} · ${o.buyerName || '—'}`}
                  meta={`Due ${fmtDate(o.dueDate)} · ${n(o.daysLate)} day${n(o.daysLate) === 1 ? '' : 's'} late`}
                  amount={fmtKES(o.amount)}
                  amountTone="danger"
                  onPress={o.dealId ? () => go(`/sales/deals/${o.dealId}`) : undefined}
                />
              ))}
            </Rows>
          </Section>
        ) : null}

        {/* Recent deals */}
        <Section title={`Recent ${T.saleDeals.toLowerCase()}`} padded={false} right={<SeeAll onPress={() => go('/sales/deals')} />}>
          {recentDeals.length === 0 ? (
            <EmptyState icon="briefcase-outline" title={`No ${T.saleDeals.toLowerCase()} yet`} />
          ) : (
            <Rows>
              {recentDeals.map(d => {
                const sc = DEAL_STATUS_STYLE[d.status] ?? DEAL_STATUS_STYLE.active;
                return (
                  <ListRow
                    key={d._id}
                    overline={d.dealNumber}
                    title={refName(d.listing, 'title', 'listingNumber') || '—'}
                    subtitle={refName(d.buyer, 'fullName') || null}
                    amount={fmtKES(d.agreedPrice)}
                    statusLabel={sc.label}
                    statusTone={sc.tone}
                    onPress={() => go(`/sales/deals/${d._id}`)}
                  />
                );
              })}
            </Rows>
          )}
        </Section>

        {/* New listings */}
        {recentListings.length > 0 ? (
          <Section title={`New ${T.saleListings.toLowerCase()}`} padded={false} right={<SeeAll onPress={() => go('/sales/listings')} />}>
            <Rows>
              {recentListings.map(l => (
                <ListRow
                  key={l._id}
                  title={l.title || l.listingNumber || '—'}
                  subtitle={[l.listingNumber, humanize(l.propertyType)].filter(Boolean).join(' · ') || null}
                  amount={fmtKES(l.askingPrice)}
                  onPress={() => go(`/sales/listings/${l._id}`)}
                />
              ))}
            </Rows>
          </Section>
        ) : null}

        {/* Quick access */}
        <Section title="Go to" padded={false}>
          <Rows>
            {quick.map(a => (
              <ListRow key={a.route} leadingIcon={a.icon} title={a.label} chevron onPress={() => go(a.route)} />
            ))}
          </Rows>
        </Section>
      </ScrollView>
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll: { padding: space.lg, gap: space.md, paddingBottom: space.xxl + space.lg },

  collected:    { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.sm, gap: 2, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.divider },
  collectedSub: { fontSize: 12, color: color.textMuted },
  pdfRow:       { flexDirection: 'row', gap: space.sm, padding: space.md },

  link: { fontSize: 12, fontWeight: '700', color: color.primary },
});

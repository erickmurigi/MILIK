import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Linking, RefreshControl, Platform } from 'react-native';
import { useLocalSearchParams, useRouter, Stack, useFocusEffect } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SummaryHeader, Section, KeyValue, ListRow, RowSeparator, ActionBar, Button, ErrorState, MenuGroup, MenuRow, theme,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { fmtMoney, fmtDate, apiError } from '../../../../utils/pmsFormat';
import { invoiceStatusOf, INVOICE_STATUS_LABEL, INVOICE_CATEGORY_LABEL, rowsOf, invoiceDetailRoute } from '../../../../utils/pmsBilling';
import { milikAlert } from '../../../../components/milik/dialog';
import { useTerms } from '../../../../utils/terms';
import { useSelector } from 'react-redux';
import type { RootState } from '../../../../redux/store';
import { CHANNELS, collectionChannels } from '../../../../services/collections';
import { hasCompanyPermission } from '../../../../utils/permissions';

type UnitRef = { _id: string; unitNumber?: string; property?: { _id?: string; propertyName?: string; propertyCode?: string } | null };

type TenantDetail = {
  _id:              string;
  name?:            string;
  phone?:           string;
  email?:           string;
  tenantCode?:      string;
  status?:          string;
  balance?:         number;
  unit?:            UnitRef | null;
  additionalUnits?: UnitRef[];
  moveInDate?:      string;
  rent?:            number;
};

type BalanceData = {
  currentBalance: number;
  totalPaid:      number;
  depositAmount:  number;
  depositHeldBy?: string;
  depositAvailable?: number;
};

type Invoice = {
  _id:             string;
  invoiceNumber?:  string;
  amount:          number;
  adjustedAmount?: number;
  outstanding?:    number;
  appliedAmount?:  number;
  status?:         string;
  computedStatus?: string;
  category?:       string;
  dueDate?:        string;
  invoiceDate?:    string;
  createdAt?:      string;
};

type Payment = {
  _id:              string;
  receiptNumber?:   string;
  referenceNumber?: string;
  amount:           number;
  paymentDate?:     string;
  isConfirmed?:     boolean;
};

const fmt = (n: number) => `KES ${fmtMoney(Math.abs(n))}`;

const INV_STATUS_TONE: Record<string, Tone> = {
  pending:        'danger',
  partially_paid: 'warning',
  paid:           'success',
  cancelled:      'neutral',
  reversed:       'neutral',
};

/** "See all" link for a Section header. */
function SeeAll({ onPress }: { onPress: () => void }) {
  return (
    <Pressable hitSlop={10} onPress={onPress} accessibilityRole="link">
      <Text style={styles.seeAll}>See all</Text>
    </Pressable>
  );
}

const cap = (s?: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ') : '—');

export default function TenantProfileScreen() {
  const T = useTerms();
  const { id }   = useLocalSearchParams<{ id: string }>();
  const router   = useRouter();

  const [tenant,     setTenant]     = useState<TenantDetail | null>(null);
  const [balance,    setBalance]    = useState<BalanceData | null>(null);
  // Equity payment link: only when the company uses Equity and this user may send links
  const { user, company } = useSelector((st: RootState) => st.auth);
  const [equityLinks, setEquityLinks] = useState(false);
  useEffect(() => {
    if (!hasCompanyPermission(user, company, CHANNELS.equity.resource, 'create', 'propertyManagement')) return;
    let alive = true;
    collectionChannels().then((list) => { if (alive) setEquityLinks(list.includes('equity')); });
    return () => { alive = false; };
  }, [user, company]);
  const [invoices,   setInvoices]   = useState<Invoice[]>([]);
  const [payments,   setPayments]   = useState<Payment[]>([]);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError,  setLoadError]  = useState<string | null>(null);
  const [smsLoading, setSmsLoading] = useState(false);
  const [waLoading,  setWaLoading]  = useState(false);
  const [restoring,  setRestoring]  = useState(false);

  // Same gates as the web Tenants page; move-out needs the separate "terminate" right the server asks for.
  const canUpdate   = hasCompanyPermission(user, company, 'tenants', 'update', 'propertyManagement');
  const canMoveOut  = hasCompanyPermission(user, company, 'tenants', 'terminate', 'propertyManagement');
  const canDeposits = hasCompanyPermission(user, company, 'deposits', 'view', 'propertyManagement');

  const loadAll = useCallback(async () => {
    // The tenant itself is essential; balance / invoices / receipts degrade gracefully on their own.
    const [tenantRes, balRes, invRes, payRes] = await Promise.allSettled([
      api.get(`/tenants/${id}`),
      api.get(`/tenants/balance/${id}`),
      api.get('/tenant-invoices', { params: { tenant: id, limit: 5, page: 1, includeSnapshots: 'true' } }),
      api.get('/rent-payments', { params: { tenant: id, limit: 5, page: 1 } }),
    ]);

    if (tenantRes.status === 'fulfilled') {
      const d = tenantRes.value.data;
      setTenant((d?.data ?? d) as TenantDetail);
      setLoadError(null);
    } else {
      setLoadError(apiError(tenantRes.reason, 'Could not load this tenant.'));
    }
    if (balRes.status === 'fulfilled') setBalance(balRes.value.data?.data ?? balRes.value.data);
    if (invRes.status === 'fulfilled') setInvoices(rowsOf<Invoice>(invRes.value.data));
    if (payRes.status === 'fulfilled') setPayments(rowsOf<Payment>(payRes.value.data));
    setLoading(false);
    setRefreshing(false);
  }, [id]);

  useEffect(() => { loadAll(); }, [loadAll]);

  const onRefresh = () => { setRefreshing(true); loadAll(); };

  // Re-read when coming back from Move out / Settle deposit / Edit so status and deposit are current.
  const firstFocus = useRef(true);
  useFocusEffect(useCallback(() => {
    if (firstFocus.current) { firstFocus.current = false; return; }
    loadAll();
  }, [loadAll]));

  const restoreTenant = () => {
    if (!tenant || restoring) return;
    milikAlert(
      `Restore ${tenant.name || T.tenant}?`,
      `Re-activating restores their occupancy and restarts billing. The ${T.unit.toLowerCase()} must still be vacant.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Restore',
          onPress: async () => {
            setRestoring(true);
            try {
              const { data } = await api.put(`/tenants/status/${id}`, { business: company?._id, status: 'active' });
              milikAlert('Restored', data?.message || `${T.tenant} restored successfully`);
              await loadAll();
            } catch (err) {
              milikAlert('Not restored', apiError(err, `Failed to restore ${T.tenant.toLowerCase()}.`));
            } finally {
              setRestoring(false);
            }
          },
        },
      ],
    );
  };

  const callTenant = () => {
    if (!tenant?.phone) return;
    Linking.openURL(`tel:${tenant.phone}`).catch(() => milikAlert('Call', 'Could not start the call.'));
  };

  if (loading) {
    return (
      <Screen>
        <Stack.Screen options={{ title: `${T.tenant} Profile` }} />
        <MilikLoader fullscreen />
      </Screen>
    );
  }

  if (!tenant) {
    return (
      <Screen>
        <Stack.Screen options={{ title: T.tenant }} />
        <ErrorState
          message={loadError ?? `${T.tenant} not found`}
          onRetry={() => { setLoading(true); loadAll(); }}
        />
      </Screen>
    );
  }

  const currentBalance = Number(balance?.currentBalance ?? tenant.balance ?? 0);
  const owes           = currentBalance > 0.009;
  const hasCredit      = currentBalance < -0.009;
  const tenantName     = tenant.name || 'Unnamed tenant';
  const allUnits       = [tenant.unit, ...(tenant.additionalUnits ?? [])].filter((u): u is UnitRef => !!u);
  const unitNumber     = allUnits.map(u => u.unitNumber).filter(Boolean).join(', ') || '—';
  const propertyName   = tenant.unit?.property?.propertyName || '';

  // Shared by the SMS and WhatsApp buttons — both open the device's own messaging app
  // pre-filled with a balance message and let the PM send or edit it themselves; neither
  // is ever sent via a company gateway. The message comes from the "Overdue Reminder"
  // template admins already configure under Company Settings > Communication, rendered
  // server-side against this tenant's real (now-authoritative) balance; if that template
  // isn't set up for this company, a plain default is used instead so the buttons always work.
  const buildReminderMessage = async (): Promise<{ phone: string; body: string }> => {
    let phone = tenant!.phone!;
    let body = `Dear ${tenantName}, your balance for ${T.unit} ${unitNumber}${propertyName ? ` (${propertyName})` : ''} is ${owes ? fmt(currentBalance) : 'settled'}. - ${tenant!.tenantCode || ''}`.trim();
    try {
      const { data } = await api.post('/communications/preview', {
        contextType: 'tenant_bulk',
        channel: 'sms',
        templateKey: 'overdue_reminder_tenant',
        recordIds: [id],
      });
      const preview = data?.previews?.[0];
      if (preview?.body) body = preview.body;
      if (preview?.recipientPhone) phone = preview.recipientPhone;
    } catch (_) {
      // Fall back to the default message built above.
    }
    return { phone, body };
  };

  const openSms = async () => {
    if (!tenant?.phone || smsLoading) return;
    setSmsLoading(true);
    const { phone, body } = await buildReminderMessage();
    setSmsLoading(false);
    const digits = phone.replace(/[^\d+]/g, '');
    const sep = Platform.OS === 'ios' ? '&' : '?';
    Linking.openURL(`sms:${digits}${sep}body=${encodeURIComponent(body)}`)
      .catch(() => milikAlert('SMS', 'Could not open the messaging app.'));
  };

  const openWhatsApp = async () => {
    if (!tenant?.phone || waLoading) return;
    setWaLoading(true);
    const { phone, body } = await buildReminderMessage();
    setWaLoading(false);
    const digits = phone.replace(/\D/g, '');
    // Kenya numbers: normalise 07xx / 01xx to international format
    const intl = digits.startsWith('0') ? `254${digits.slice(1)}` : digits;
    Linking.openURL(`https://wa.me/${intl}?text=${encodeURIComponent(body)}`)
      .catch(() => milikAlert('WhatsApp', 'Could not open WhatsApp.'));
  };

  const status       = String(tenant.status || 'active').toLowerCase();
  const isActive     = !['terminated', 'moved_out', 'inactive', 'evicted'].includes(status);
  const isTerminated = status === 'terminated' || status === 'moved_out';
  const depositHeld  = Number(balance?.depositAvailable ?? 0);
  const showSettle   = canDeposits && (isTerminated || (!isActive && depositHeld > 0.009));
  const showManage   = canUpdate || (isActive && canMoveOut) || showSettle;

  const tenantPath = `?tenant=${id}&tenantName=${encodeURIComponent(tenantName)}`;

  return (
    <>
      <Stack.Screen options={{ title: tenantName }} />
      <Screen>
        <ScrollView
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.color.primary} />}
        >
          <SummaryHeader
            overline={tenant.tenantCode}
            title={tenantName}
            subtitle={`${T.unit} ${unitNumber}${propertyName ? ` · ${propertyName}` : ''}`}
            status={tenant.status}
            amount={owes || hasCredit ? fmt(currentBalance) : 'Settled'}
            amountCaption={hasCredit ? 'Credit' : owes ? 'Balance due' : undefined}
            meta={[
              { icon: 'call-outline', text: tenant.phone },
              { icon: 'calendar-outline', text: tenant.moveInDate ? `Moved in ${fmtDate(tenant.moveInDate)}` : null },
            ]}
          />

          {tenant.phone ? (
            <View style={styles.contactRow}>
              <Button title="Call" icon="call-outline" variant="outline" compact flex onPress={callTenant} />
              <Button title="WhatsApp" icon="logo-whatsapp" variant="outline" compact flex loading={waLoading} onPress={openWhatsApp} />
              <Button title="SMS" icon="chatbubble-ellipses-outline" variant="outline" compact flex loading={smsLoading} onPress={openSms} />
            </View>
          ) : null}

          <Section title="Account">
            <KeyValue
              label={hasCredit ? 'Credit' : 'Balance due'}
              value={owes || hasCredit ? fmt(currentBalance) : 'Settled'}
              tone={owes ? 'danger' : 'success'}
              strong
            />
            <KeyValue label="Total paid" value={fmt(balance?.totalPaid ?? 0)} />
            <KeyValue label="Deposit" value={fmt(balance?.depositAmount ?? 0)} />
            {equityLinks ? (
              <KeyValue
                label="Equity payment link"
                value="Send link"
                onPress={() => router.push({
                  pathname: '/pms/collections',
                  params: { channel: 'equity', tenant: String(id), name: tenantName, ...(owes ? { amount: currentBalance.toFixed(2) } : {}) },
                } as any)}
              />
            ) : null}
            <KeyValue label="Statement" value="View full statement" onPress={() => router.push(`/pms/tenants/${id}/statement` as any)} last />
          </Section>

          {showManage ? (
            <MenuGroup title="Manage">
              {canUpdate ? (
                <MenuRow icon="create-outline" label={`Edit ${T.tenant.toLowerCase()}`} onPress={() => router.push({ pathname: '/pms/tenants/new', params: { id } } as any)} />
              ) : null}
              {isActive && canMoveOut ? (
                <MenuRow icon="exit-outline" label="Move out" sub="End the tenancy, free the unit, stop billing" onPress={() => router.push(`/pms/tenants/${id}/move-out` as any)} />
              ) : null}
              {showSettle ? (
                <MenuRow
                  icon="wallet-outline"
                  label="Settle deposit"
                  sub={depositHeld > 0.009 ? `${fmt(depositHeld)} still held` : 'Deposit history'}
                  tone={depositHeld > 0.009 ? 'warning' : undefined}
                  onPress={() => router.push(`/pms/tenants/${id}/deposit` as any)}
                />
              ) : null}
              {isTerminated && canUpdate ? (
                <MenuRow icon="refresh-outline" label={`Restore ${T.tenant.toLowerCase()}`} busy={restoring} onPress={restoreTenant} />
              ) : null}
            </MenuGroup>
          ) : null}

          <Section title="Details">
            <KeyValue label="Phone" value={tenant.phone || '—'} />
            <KeyValue label="Email" value={tenant.email || '—'} />
            <KeyValue label="Move-in" value={fmtDate(tenant.moveInDate)} />
            <KeyValue label={`${T.rent} (p.m.)`} value={tenant.rent ? fmt(tenant.rent) : '—'} />
            <KeyValue label="Status" value={cap(tenant.status)} last />
          </Section>

          <Section
            title="Recent invoices"
            padded={false}
            right={<SeeAll onPress={() => router.push(`/pms/invoices${tenantPath}` as any)} />}
          >
            {invoices.length === 0 ? (
              <Text style={styles.emptyListText}>No invoices yet</Text>
            ) : invoices.slice(0, 5).map((inv, i) => {
              const st = invoiceStatusOf(inv);
              return (
                <View key={inv._id}>
                  {i > 0 ? <RowSeparator /> : null}
                  <ListRow
                    title={inv.invoiceNumber || INVOICE_CATEGORY_LABEL[inv.category ?? ''] || T.invoice}
                    subtitle={[INVOICE_CATEGORY_LABEL[inv.category ?? ''], fmtDate(inv.invoiceDate || inv.dueDate || inv.createdAt)].filter(Boolean).join(' · ')}
                    amount={fmt(inv.adjustedAmount ?? inv.amount)}
                    statusLabel={INVOICE_STATUS_LABEL[st] ?? st}
                    statusTone={INV_STATUS_TONE[st] ?? 'neutral'}
                    onPress={() => router.push(invoiceDetailRoute(inv, String(id)))}
                  />
                </View>
              );
            })}
          </Section>

          <Section
            title="Recent payments"
            padded={false}
            right={<SeeAll onPress={() => router.push(`/pms/receipts${tenantPath}` as any)} />}
          >
            {payments.length === 0 ? (
              <Text style={styles.emptyListText}>No payments recorded</Text>
            ) : payments.slice(0, 5).map((pay, i) => (
              <View key={pay._id}>
                {i > 0 ? <RowSeparator /> : null}
                <ListRow
                  title={pay.receiptNumber || pay.referenceNumber || 'Payment'}
                  subtitle={fmtDate(pay.paymentDate)}
                  amount={fmt(pay.amount)}
                  statusLabel={pay.isConfirmed ? 'Confirmed' : 'Pending'}
                  statusTone={pay.isConfirmed ? 'success' : 'warning'}
                  onPress={() => router.push(`/pms/receipts/${pay._id}` as any)}
                />
              </View>
            ))}
          </Section>
        </ScrollView>

        <ActionBar>
          <Button
            title="Book invoice"
            icon="add-circle-outline"
            variant="outline"
            flex
            onPress={() => router.push(`/pms/invoices/new?tenant=${id}` as any)}
          />
          <Button
            title="Record receipt"
            icon="cash-outline"
            flex
            onPress={() => router.push(`/pms/receipts/new${tenantPath}` as any)}
          />
        </ActionBar>
      </Screen>
    </>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll:        { padding: space.lg, paddingBottom: space.xxl, gap: space.md },
  contactRow:    { flexDirection: 'row', gap: space.sm },
  seeAll:        { fontSize: 12, fontWeight: '700', color: color.primary },
  emptyListText: { fontSize: 13, color: color.textMuted, textAlign: 'center', paddingVertical: space.lg },
});

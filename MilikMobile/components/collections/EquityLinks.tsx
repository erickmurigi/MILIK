// Equity Bank payment links: Equity has no pay-anytime till like Co-op/KCB, so the tenant is sent a link
// (Equity delivers it by SMS or email) and the payment is receipted to them when Equity reports it paid.
// Same endpoints and rules as the web's Equity Payment Links page.
import { useEffect, useState } from 'react';
import { View, Text, StyleSheet, FlatList, Pressable, ActivityIndicator, RefreshControl, ScrollView } from 'react-native';
import Modal from '../milik/Modal';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSelector } from 'react-redux';
import type { RootState } from '../../redux/store';
import api from '../../services/api';
import MilikLoader from '../ui/MilikLoader';
import { ErrorBanner } from '../ui/PmsStates';
import {
  SearchBar, FilterTabs, StatusPill, Button, IconButton, Notice, RowSeparator, TextField, FieldLabel, FormFooter,
  EmptyState, ErrorState, LoadingFooter, Fab, listStyles, theme, tones, longList,
} from '../milik';
import type { Tone } from '../milik';
import { useDebounced, usePmsList } from '../../hooks/usePmsList';
import { apiError, cleanDecimal, fmtDate, fmtKES } from '../../utils/pmsFormat';
import { milikAlert } from '../milik/dialog';
import { hasCompanyPermission } from '../../utils/permissions';
import { useTerms } from '../../utils/terms';
import { CHANNELS } from '../../services/collections';
import TenantPicker, { TenantOption } from './TenantPicker';

type Link = {
  _id: string;
  externalRef?: string;
  amount: number;
  description?: string;
  status: string;
  payerName?: string;
  payerPhone?: string;
  notifications?: string[];
  createdAt?: string;
  paidAt?: string;
  expiryDate?: string;
  failureReason?: string;
  tenant?: { _id?: string; name?: string; tenantCode?: string; unit?: { unitNumber?: string } } | null;
  matchedReceipt?: { receiptNumber?: string; referenceNumber?: string } | null;
  metadata?: { autoReceiptSkipReason?: string };
};

const STATUS_META: Record<string, { label: string; tone: Tone }> = {
  pending:   { label: 'Pending',   tone: 'warning' },
  sent:      { label: 'Link sent', tone: 'info' },
  paid:      { label: 'Paid',      tone: 'success' },
  failed:    { label: 'Failed',    tone: 'danger' },
  expired:   { label: 'Expired',   tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

/** A tenant to send a link to straight away (from the tenant's page). */
export type LinkStart = { tenantId: string; tenantName: string; amount?: string };

export default function EquityLinks({ start }: { start?: LinkStart }) {
  const { user, company } = useSelector((st: RootState) => st.auth);
  const canSend = hasCompanyPermission(user, company, CHANNELS.equity.resource, 'create', 'propertyManagement');
  const canCancel = hasCompanyPermission(user, company, CHANNELS.equity.resource, 'delete', 'propertyManagement');
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounced(search.trim(), 400);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [sending, setSending] = useState<LinkStart | null>(null);

  useEffect(() => { if (start?.tenantId && canSend) setSending(start); }, [start?.tenantId]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = usePmsList<Link, Record<string, number>>({
    path: CHANNELS.equity.path,
    params: { status: filter === 'all' ? undefined : filter, search: debouncedSearch || undefined },
    parse: (d: any) => ({ rows: d?.data ?? [], pages: d?.pages, total: d?.total, extra: d?.summary ?? {} }),
  });
  const counts = list.extra ?? {};

  const cancel = (item: Link) => {
    milikAlert('Cancel payment link', `Cancel the ${fmtKES(item.amount)} link sent to ${item.payerName || item.tenant?.name || 'this tenant'}?`, [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Cancel link', style: 'destructive',
        onPress: async () => {
          setBusyId(item._id);
          try {
            await api.post(`${CHANNELS.equity.path}/${item._id}/cancel`, {});
            list.reload();
          } catch (err) {
            milikAlert('Not done', apiError(err, 'Failed to cancel the link.'));
          } finally { setBusyId(null); }
        },
      },
    ]);
  };

  const renderItem = ({ item }: { item: Link }) => {
    const sm = STATUS_META[item.status] ?? STATUS_META.pending;
    const who = item.tenant?.name || item.payerName || 'Tenant';
    const open = item.status === 'pending' || item.status === 'sent';
    const note = item.status === 'failed' ? item.failureReason : item.status === 'paid' && !item.matchedReceipt ? item.metadata?.autoReceiptSkipReason : '';
    return (
      <View style={s.item}>
        <View style={s.row}>
          <View style={s.rowMain}>
            <Text style={s.overline} numberOfLines={1}>{item.externalRef || '—'}</Text>
            <Text style={s.title} numberOfLines={1}>{who}{item.tenant?.unit?.unitNumber ? ` · ${item.tenant.unit.unitNumber}` : ''}</Text>
            {item.description ? <Text style={s.sub} numberOfLines={1}>{item.description}</Text> : null}
          </View>
          <View style={s.rowRight}>
            <Text style={s.amount}>{fmtKES(item.amount)}</Text>
            <StatusPill size="sm" label={sm.label} tone={sm.tone} />
          </View>
        </View>
        {item.matchedReceipt ? (
          <View style={s.infoRow}>
            <Ionicons name="receipt-outline" size={13} color={tones.success.fg} />
            <Text style={[s.infoText, { color: tones.success.fg }]} numberOfLines={1}>
              {item.matchedReceipt.receiptNumber || item.matchedReceipt.referenceNumber || 'Receipt linked'}
            </Text>
          </View>
        ) : null}
        {note ? (
          <View style={s.infoRow}>
            <Ionicons name="warning-outline" size={13} color={tones.warning.fg} />
            <Text style={[s.infoText, { color: tones.warning.fg }]}>{note}</Text>
          </View>
        ) : null}
        <View style={s.footer}>
          <Text style={s.meta} numberOfLines={1}>
            {item.status === 'paid' && item.paidAt ? `Paid ${fmtDate(item.paidAt)}` : `Sent ${fmtDate(item.createdAt)}`}
            {open && item.expiryDate ? ` · expires ${fmtDate(item.expiryDate)}` : ''}
            {item.notifications?.length ? ` · ${item.notifications.join(', ')}` : ''}
          </Text>
          {busyId === item._id ? (
            <ActivityIndicator size="small" color={theme.color.primary} />
          ) : open && canCancel ? (
            <Button title="Cancel" variant="danger" icon="close-circle-outline" compact disabled={!!busyId} onPress={() => cancel(item)} />
          ) : null}
        </View>
      </View>
    );
  };

  const statusItems = [
    { key: 'all', label: 'All' },
    ...CHANNELS.equity.statuses.map((k) => ({ key: k, label: STATUS_META[k]?.label ?? k, count: counts[k] ?? 0 })),
  ];

  return (
    <View style={{ flex: 1 }}>
      <SearchBar value={search} onChangeText={setSearch} placeholder={CHANNELS.equity.search} />
      <FilterTabs items={statusItems} value={filter} onChange={setFilter} />

      {list.loading ? (
        <MilikLoader fullscreen />
      ) : list.error && list.items.length === 0 ? (
        <ErrorState message={list.error} onRetry={list.retry} />
      ) : (
        <FlatList
          data={list.items}
          keyExtractor={(item) => item._id}
          renderItem={renderItem}
          extraData={busyId}
          ItemSeparatorComponent={RowSeparator}
          contentContainerStyle={canSend ? listStyles.content : listStyles.contentNoFab}
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />}
          {...longList}
          onEndReached={list.loadMore}
          onEndReachedThreshold={0.3}
          ListHeaderComponent={list.error ? <ErrorBanner message={list.error} onRetry={list.reload} /> : null}
          ListEmptyComponent={
            <EmptyState
              icon="link-outline"
              title={debouncedSearch ? 'No matching links' : 'No payment links yet'}
              message={debouncedSearch ? 'Nothing matches this search.' : 'Send a tenant an Equity Bank link to pay by card, bank or M-Pesa.'}
            />
          }
          ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
        />
      )}

      {canSend ? <Fab icon="send" label="Send payment link" onPress={() => setSending({ tenantId: '', tenantName: '' })} /> : null}

      <SendLinkSheet
        start={sending}
        onClose={() => setSending(null)}
        onSent={() => { setSending(null); list.reload(); }}
      />
    </View>
  );
}

function Choice({ on, label, icon, onPress }: { on: boolean; label: string; icon: any; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[s.choice, on && s.choiceOn]} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
      <Ionicons name={on ? 'checkbox' : 'square-outline'} size={18} color={on ? theme.color.primary : theme.color.textFaint} />
      <Ionicons name={icon} size={15} color={theme.color.textMuted} />
      <Text style={s.choiceText}>{label}</Text>
    </Pressable>
  );
}

function SendLinkSheet({ start, onClose, onSent }: { start: LinkStart | null; onClose: () => void; onSent: () => void }) {
  const T = useTerms();
  const [tenant, setTenant] = useState<{ _id: string; name: string } | null>(null);
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [sms, setSms] = useState(true);
  const [email, setEmail] = useState(false);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!start) return;
    setTenant(start.tenantId ? { _id: start.tenantId, name: start.tenantName } : null);
    setAmount(start.amount ?? '');
    setDescription('');
    setSms(true); setEmail(false); setSaving(false);
  }, [start]);

  const amountNum = Number(amount || 0);
  const ready = !!tenant && amountNum > 0 && (sms || email) && !saving;

  const send = async () => {
    if (!ready || !tenant) return;
    setSaving(true);
    try {
      await api.post(CHANNELS.equity.path, {
        tenantId: tenant._id,
        amount: amountNum,
        description: description.trim() || undefined,
        notifications: [sms && 'SMS', email && 'EMAIL'].filter(Boolean),
      });
      milikAlert('Link sent', `Equity Bank is sending ${tenant.name} a link to pay ${fmtKES(amountNum)}. The receipt is recorded when they pay.`);
      onSent();
    } catch (err) {
      milikAlert('Not sent', apiError(err, 'Failed to send the payment link.'));
      setSaving(false);
    }
  };


  return (
    <Modal visible={!!start} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => { if (!saving) onClose(); }}>
      <SafeAreaView style={s.modal} edges={['top', 'bottom']}>
        <View style={s.header}>
          <Text style={[s.headerTitle, { flex: 1 }]}>Send payment link</Text>
          {!saving ? <IconButton icon="close" label="Close" onPress={onClose} /> : null}
        </View>
        <ScrollView contentContainerStyle={s.form} keyboardShouldPersistTaps="handled">
          <View>
            <FieldLabel label={T.tenant} required />
            <Pressable style={s.picker} onPress={() => setPicking(true)} disabled={saving} accessibilityRole="button">
              <Ionicons name="person-outline" size={16} color={theme.color.textMuted} />
              <Text style={[s.pickerText, !tenant && { color: theme.color.placeholder }]} numberOfLines={1}>
                {tenant?.name || `Choose a ${T.tenant.toLowerCase()}`}
              </Text>
              <Ionicons name="chevron-forward" size={16} color={theme.color.textFaint} />
            </Pressable>
          </View>
          <TextField label="Amount" required prefix="KES" keyboardType="decimal-pad" value={amount}
            onChangeText={(v) => setAmount(cleanDecimal(v))} placeholder="0.00" editable={!saving} />
          <TextField label="Description" value={description} onChangeText={setDescription}
            placeholder={`e.g. ${T.rent} for ${new Date().toLocaleString('en-KE', { month: 'long' })}`} editable={!saving} maxLength={120} />
          <View>
            <FieldLabel label="Equity sends the link by" required />
            <View style={s.choices}>
              <Choice on={sms} label="SMS" icon="chatbubble-outline" onPress={() => setSms((v) => !v)} />
              <Choice on={email} label="Email" icon="mail-outline" onPress={() => setEmail((v) => !v)} />
            </View>
          </View>
          <Notice tone="info" text="The link stays open for 7 days. The receipt is recorded automatically when the tenant pays." />
        </ScrollView>
        <FormFooter>
          <Button title="Cancel" variant="ghost" onPress={onClose} disabled={saving} />
          <Button title="Send link" icon="send" onPress={send} disabled={!ready} loading={saving} />
        </FormFooter>
      </SafeAreaView>

      <TenantPicker
        visible={picking}
        title={`Send link to ${T.tenant.toLowerCase()}`}
        onPick={(t: TenantOption) => { setTenant({ _id: t._id, name: t.name }); setPicking(false); }}
        onClose={() => setPicking(false)}
      />
    </Modal>
  );
}

const { color, space, radius } = theme;
const s = StyleSheet.create({
  item:       { backgroundColor: color.surface, paddingHorizontal: space.lg, paddingVertical: 11, gap: 6 },
  row:        { flexDirection: 'row', alignItems: 'center', gap: space.md },
  rowMain:    { flex: 1, minWidth: 0, gap: 1 },
  overline:   { fontSize: 10.5, fontWeight: '700', color: color.textFaint, letterSpacing: 0.4 },
  title:      { fontSize: 14.5, fontWeight: '600', color: color.text },
  sub:        { fontSize: 12.5, color: color.textMuted },
  rowRight:   { alignItems: 'flex-end', gap: 5 },
  amount:     { fontSize: 14.5, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'] },
  infoRow:    { flexDirection: 'row', alignItems: 'center', gap: 6 },
  infoText:   { flex: 1, fontSize: 12.5, fontWeight: '600', color: color.text },
  footer:     { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, minHeight: 36 },
  meta:       { flex: 1, fontSize: 11.5, color: color.textFaint },

  modal:       { flex: 1, backgroundColor: color.background },
  header:      { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  headerTitle: { fontSize: 17, fontWeight: '700', color: color.text },
  form:        { padding: space.lg, gap: space.md },
  picker:      { height: 44, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, borderRadius: radius.sm, backgroundColor: color.surface, borderWidth: 1, borderColor: color.border },
  pickerText:  { flex: 1, fontSize: 14, fontWeight: '600', color: color.text },
  choices:     { flexDirection: 'row', gap: space.sm },
  choice:      { flex: 1, height: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.md, borderRadius: radius.sm, backgroundColor: color.surface, borderWidth: 1, borderColor: color.border },
  choiceOn:    { borderColor: color.primary, backgroundColor: color.primaryTint },
  choiceText:  { fontSize: 14, fontWeight: '600', color: color.text },
});

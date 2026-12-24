import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, RefreshControl, Linking, KeyboardAvoidingView, Platform, useWindowDimensions } from 'react-native';
import Modal from '../../../../components/milik/Modal';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { DateField } from '../../../../components/ui/DateField';
import { Dropdown } from '../../../../components/ui/Dropdown';
import { useSaleRecordSearch } from '../../../../hooks/useSaleRecordSearch';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SummaryHeader, Section, KeyValue, ActionBar, Button, StatusPill, Notice, ListRow, RowSeparator,
  ErrorState, TextField, FieldLabel, theme, tones,
  SheetFoot,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { useSaleSettings } from '../../../../hooks/useSaleSettings';
import { fmtDate, fmtMoney, todayISO } from '../../../../utils/pmsFormat';
import {
  ACTIVITY_OUTCOMES, ACTIVITY_TYPES, activityDate, followUpOverdue, humanize, leadStatusStyle, refName, saleError,
} from '../../../../utils/sales';
import { milikAlert } from '../../../../components/milik/dialog';

type Icon = React.ComponentProps<typeof Ionicons>['name'];

type Activity = {
  _id:             string;
  type:            string;
  subject?:        string;
  notes?:          string;
  date?:           string;
  outcome?:        string;
  nextAction?:     string;
  nextActionDate?: string;
};

type Lead = {
  _id:               string;
  leadNumber?:       string;
  fullName:          string;
  phone?:            string;
  email?:            string;
  source?:           string;
  status:            string;
  budgetMin?:        number;
  budgetMax?:        number;
  notes?:            string;
  lostReason?:       string;
  nextFollowUpDate?: string;
  lastContactDate?:  string;
  assignedAgent?:    { fullName?: string; phone?: string };
  interestedListings?: { _id: string; listingNumber?: string; title?: string }[];
  convertedBuyer?:   { _id?: string; buyerNumber?: string; fullName?: string } | null;
  convertedAt?:      string;
};

const ACT_ICONS: Record<string, Icon> = {
  call: 'call-outline', email: 'mail-outline', meeting: 'people-outline',
  site_visit: 'home-outline', whatsapp: 'chatbubble-outline',
  note: 'document-text-outline', follow_up: 'notifications-outline',
};
const OUTCOME_TONE: Record<string, Tone> = {
  positive: 'success', neutral: 'neutral', negative: 'danger', no_answer: 'warning', not_applicable: 'neutral',
};

const budgetText = (min?: number, max?: number) => {
  if (!min && !max) return null;
  if (min && max) return `KES ${fmtMoney(min)} – ${fmtMoney(max)}`;
  return max ? `Up to KES ${fmtMoney(max)}` : `From KES ${fmtMoney(min)}`;
};

export default function LeadDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { height } = useWindowDimensions();
  const { stages, sources, terms: T } = useSaleSettings();

  const [lead,       setLead]       = useState<Lead | null>(null);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [actsErr,    setActsErr]    = useState<string | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const reqRef = useRef(0);
  const termRef = useRef(T);   // read inside load() so the settings arriving does not refetch the lead
  termRef.current = T;

  // Status sheet
  const [statusModal,  setStatusModal]  = useState(false);
  const [newStatus,    setNewStatus]    = useState('');
  const [lostReason,   setLostReason]   = useState('');
  const [savingStatus, setSavingStatus] = useState(false);

  // Convert sheet
  const [convertModal, setConvertModal] = useState(false);
  const [idNumber,     setIdNumber]     = useState('');
  const [converting,   setConverting]   = useState(false);

  // Convert-to-offer sheet
  const [offerModal,     setOfferModal]     = useState(false);
  const [offerListingId, setOfferListingId] = useState('');
  const [offerPickerOpen, setOfferPickerOpen] = useState(false);
  // Units that can take an offer, searched on the server (works for any number of units)
  const offerListingSearch = useSaleRecordSearch('listing', offerListingId, { params: { statuses: 'available,reserved' }, enabled: offerModal });
  const [offerAmount,    setOfferAmount]    = useState('');
  const [offerValidity,  setOfferValidity]  = useState('');
  const [convertingOffer, setConvertingOffer] = useState(false);

  // Activity sheet
  const [actModal,   setActModal]   = useState(false);
  const [actType,    setActType]    = useState<string>('call');
  const [actSubject, setActSubject] = useState('');
  const [actNotes,   setActNotes]   = useState('');
  const [actDate,    setActDate]    = useState(todayISO());
  const [actOutcome, setActOutcome] = useState<string>('not_applicable');
  const [nextAction, setNextAction] = useState('');
  const [nextDate,   setNextDate]   = useState('');
  const [savingAct,  setSavingAct]  = useState(false);
  const busyRef = useRef(false);

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent') => {
    const rid = ++reqRef.current;
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    // The lead is the page; its activity log is a separate endpoint (own permission) and may fail alone.
    const [l, a] = await Promise.allSettled([
      api.get(`/sale/leads/${id}`),
      api.get('/sale/activities', { params: { relatedLead: id, limit: 100 } }),
    ]);
    if (rid !== reqRef.current) return;
    if (l.status === 'fulfilled') { setLead(l.value.data); setError(null); }
    else setError(saleError(l.reason, `Could not load this ${termRef.current.saleLead.toLowerCase()}.`));
    if (a.status === 'fulfilled') { setActivities(Array.isArray(a.value.data?.data) ? a.value.data.data : []); setActsErr(null); }
    else setActsErr(saleError(a.reason, 'Could not load the activity log.'));
    setLoading(false);
    setRefreshing(false);
  }, [id]);

  useEffect(() => { load('initial'); }, [load]);

  const statusLabel = useMemo(() => {
    const map = new Map(stages.map(s => [s.value, s.label]));
    return (v: string) => map.get(v) ?? humanize(v);
  }, [stages]);
  const sourceLabel = useMemo(() => {
    const map = new Map(sources.map(s => [s.value, s.label]));
    return (v?: string) => (v ? map.get(v) ?? humanize(v) : '—');
  }, [sources]);

  const openStatus = () => { setNewStatus(lead?.status ?? ''); setLostReason(lead?.lostReason ?? ''); setStatusModal(true); };

  const saveStatus = async () => {
    if (busyRef.current || !lead || !newStatus || newStatus === lead.status && newStatus !== 'lost') { setStatusModal(false); return; }
    busyRef.current = true; setSavingStatus(true);
    try {
      await api.put(`/sale/leads/${id}`, { status: newStatus, ...(newStatus === 'lost' ? { lostReason: lostReason.trim() } : {}) });
      setStatusModal(false);
      await load('silent');
    } catch (err) {
      milikAlert('Not updated', saleError(err, 'Failed to update the status.'));
    } finally { busyRef.current = false; setSavingStatus(false); }
  };

  const convert = async () => {
    if (busyRef.current) return;
    busyRef.current = true; setConverting(true);
    try {
      await api.patch(`/sale/leads/${id}/convert`, { idNumber: idNumber.trim() });
      setConvertModal(false);
      setIdNumber('');
      await load('silent');
    } catch (err) {
      milikAlert('Not converted', saleError(err, `Failed to convert the ${T.saleLead.toLowerCase()}.`));
    } finally { busyRef.current = false; setConverting(false); }
  };

  const openOfferModal = () => {
    setOfferListingId(''); setOfferAmount(''); setOfferValidity('');
    setOfferPickerOpen(false);
    setOfferModal(true);
  };

  const convertToOffer = async () => {
    if (busyRef.current || !offerListingId || !offerAmount.trim()) return;
    busyRef.current = true; setConvertingOffer(true);
    try {
      const { data } = await api.post(`/sale/leads/${id}/convert-to-offer`, {
        listing: offerListingId,
        offerAmount: Number(offerAmount),
        validityDate: offerValidity || null,
        agent: lead?.assignedAgent ? (lead.assignedAgent as any)._id : undefined,
      });
      setOfferModal(false);
      const offerId = data?.offer?._id;
      if (offerId) router.push(`/sales/offers/${offerId}` as any);
      else await load('silent');
    } catch (err) {
      milikAlert('Not converted', saleError(err, `Failed to create an ${T.saleOffer.toLowerCase()}.`));
    } finally { busyRef.current = false; setConvertingOffer(false); }
  };

  const openActivity = () => {
    setActType('call'); setActSubject(''); setActNotes(''); setActOutcome('not_applicable');
    setActDate(todayISO()); setNextAction(''); setNextDate('');
    setActModal(true);
  };

  const logActivity = async () => {
    if (busyRef.current) return;
    busyRef.current = true; setSavingAct(true);
    try {
      await api.post('/sale/activities', {
        relatedLead:    id,
        type:           actType,
        subject:        actSubject.trim(),
        notes:          actNotes.trim(),
        date:           activityDate(actDate),
        outcome:        actOutcome,
        nextAction:     nextAction.trim(),
        nextActionDate: nextDate || null,
      });
      setActModal(false);
      await load('silent');
    } catch (err) {
      milikAlert('Not saved', saleError(err, 'Failed to log the activity.'));
    } finally { busyRef.current = false; setSavingAct(false); }
  };

  if (loading && !lead) return <MilikLoader fullscreen />;
  if (!lead) {
    return <Screen><ErrorState message={error || `Could not load this ${T.saleLead.toLowerCase()}.`} onRetry={() => load('initial')} /></Screen>;
  }

  const sc        = leadStatusStyle(lead.status);
  const budget    = budgetText(lead.budgetMin, lead.budgetMax);
  const converted = !!lead.convertedBuyer || lead.status === 'converted';
  const overdue   = followUpOverdue(lead.nextFollowUpDate, lead.status);
  const agent     = refName(lead.assignedAgent, 'fullName');
  const phone     = lead.phone;
  const statusChoices = stages.filter(s => s.value !== 'converted');
  const interested = lead.interestedListings ?? [];

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
      >
        {/* a refresh that failed keeps the old data on screen, so say so */}
        {error ? <View style={{ marginHorizontal: -space.lg }}><ErrorBanner message={error} onRetry={() => load('refresh')} /></View> : null}

        <SummaryHeader
          overline={lead.leadNumber}
          title={lead.fullName}
          status={statusLabel(lead.status)}
          statusTone={sc.tone}
          meta={[
            { icon: 'megaphone-outline', text: lead.source ? sourceLabel(lead.source) : null },
            { icon: 'person-outline', text: agent || null },
          ]}
        />

        {converted ? (
          <Notice
            tone="success"
            icon="checkmark-circle-outline"
            text={`Converted to ${T.saleBuyer.toLowerCase()}${lead.convertedBuyer ? `: ${[lead.convertedBuyer.buyerNumber, lead.convertedBuyer.fullName].filter(Boolean).join(' · ')}` : ''}${lead.convertedAt ? ` on ${fmtDate(lead.convertedAt)}` : ''}`}
          />
        ) : null}

        {overdue ? <Notice tone="danger" icon="alarm-outline" text={`Follow-up was due ${fmtDate(lead.nextFollowUpDate)}.`} /> : null}

        <Section title="Contact">
          <KeyValue label="Phone" value={phone} onPress={phone ? () => Linking.openURL(`tel:${phone.replace(/[^\d+]/g, '')}`).catch(() => {}) : undefined} />
          <KeyValue label="Email" value={lead.email} onPress={lead.email ? () => Linking.openURL(`mailto:${lead.email}`).catch(() => {}) : undefined} last />
          {!phone && !lead.email ? <Text style={styles.empty}>No contact details.</Text> : null}
        </Section>

        <Section title="Details">
          <KeyValue label="Source" value={sourceLabel(lead.source)} />
          <KeyValue label="Budget" value={budget ?? ''} />
          <KeyValue label={T.saleAgent} value={agent} />
          <KeyValue label="Next follow-up" value={lead.nextFollowUpDate ? fmtDate(lead.nextFollowUpDate) : ''} tone={overdue ? 'danger' : undefined} />
          <KeyValue label="Last contact" value={lead.lastContactDate ? fmtDate(lead.lastContactDate) : ''} />
          <KeyValue label="Lost because" value={lead.status === 'lost' ? lead.lostReason : ''} last={!lead.notes} />
          {lead.notes ? <Text style={styles.notes}>{lead.notes}</Text> : null}
        </Section>

        {interested.length > 0 ? (
          <Section title="Interested in" padded={false}>
            {interested.map((l, i) => (
              <View key={l._id}>
                {i > 0 ? <RowSeparator /> : null}
                <ListRow leadingIcon="home-outline" title={[l.listingNumber, l.title].filter(Boolean).join(' · ') || '—'} chevron onPress={() => router.push(`/sales/listings/${l._id}` as any)} />
              </View>
            ))}
          </Section>
        ) : null}

        <Section
          title={`Activities · ${activities.length}`}
          right={
            <Pressable hitSlop={10} onPress={openActivity} style={styles.headLink} accessibilityRole="button" accessibilityLabel="Log activity">
              <Ionicons name="add" size={15} color={theme.color.primary} />
              <Text style={styles.headLinkTxt}>Log</Text>
            </Pressable>
          }
        >
          {actsErr ? <Text style={styles.err}>{actsErr}</Text>
          : activities.length === 0 ? <Text style={styles.empty}>No activities logged yet.</Text>
          : activities.map((act, i) => (
              <View key={act._id} style={[styles.act, i > 0 && styles.actTopBorder]}>
                <View style={styles.actIcon}>
                  <Ionicons name={ACT_ICONS[act.type] ?? 'ellipse-outline'} size={14} color={theme.color.primary} />
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <View style={styles.actHead}>
                    <Text style={styles.actType}>{humanize(act.type)}</Text>
                    {act.date ? <Text style={styles.actDate}>{fmtDate(act.date)}</Text> : null}
                  </View>
                  {act.subject ? <Text style={styles.actSubject}>{act.subject}</Text> : null}
                  {act.notes ? <Text style={styles.actNotes}>{act.notes}</Text> : null}
                  {act.outcome && act.outcome !== 'not_applicable' ? (
                    <View style={{ marginTop: 2 }}><StatusPill label={humanize(act.outcome)} tone={OUTCOME_TONE[act.outcome] ?? 'neutral'} size="sm" /></View>
                  ) : null}
                  {act.nextAction || act.nextActionDate ? (
                    <Text style={styles.actNext}>Next: {act.nextAction || 'follow up'}{act.nextActionDate ? ` · ${fmtDate(act.nextActionDate)}` : ''}</Text>
                  ) : null}
                </View>
              </View>
            ))}
        </Section>
      </ScrollView>

      <ActionBar>
        {!converted ? <Button title="Status" icon="swap-horizontal-outline" variant="outline" flex onPress={openStatus} /> : null}
        <Button title={T.saleOffer} icon="pricetag-outline" variant="outline" flex onPress={openOfferModal} />
        {!converted ? <Button title={`To ${T.saleBuyer.toLowerCase()}`} icon="person-add-outline" flex onPress={() => setConvertModal(true)} /> : null}
      </ActionBar>

      {/* Status sheet */}
      <Sheet visible={statusModal} busy={savingStatus} maxHeight={height * 0.85} title="Change status" onClose={() => setStatusModal(false)}
        actions={<><Button title="Back" variant="outline" flex disabled={savingStatus} onPress={() => setStatusModal(false)} /><Button title="Save status" flex loading={savingStatus} onPress={saveStatus} /></>}>
        <View style={styles.chipWrap}>
          {statusChoices.map(st => <Chip key={st.value} label={st.label} active={newStatus === st.value} onPress={() => setNewStatus(st.value)} />)}
        </View>
        {newStatus === 'lost' ? (
          <TextField label="Why was it lost?" value={lostReason} onChangeText={setLostReason} placeholder="e.g. Bought elsewhere" />
        ) : null}
      </Sheet>

      {/* Convert sheet */}
      <Sheet visible={convertModal} busy={converting} title={`Convert to ${T.saleBuyer.toLowerCase()}`} onClose={() => setConvertModal(false)}
        message={`${lead.fullName} becomes a registered ${T.saleBuyer.toLowerCase()} and this ${T.saleLead.toLowerCase()} is marked converted. You cannot change its status afterwards.`}
        actions={<><Button title="Back" variant="outline" flex disabled={converting} onPress={() => setConvertModal(false)} /><Button title="Convert" icon="person-add-outline" flex loading={converting} onPress={convert} /></>}>
        <TextField label="ID / passport number" value={idNumber} onChangeText={setIdNumber} placeholder="Optional" autoCapitalize="characters" />
      </Sheet>

      {/* Convert-to-offer sheet */}
      <Sheet visible={offerModal} busy={convertingOffer} maxHeight={height * 0.85} title={`Make an ${T.saleOffer.toLowerCase()}`} onClose={() => setOfferModal(false)}
        message={`Creates an ${T.saleOffer.toLowerCase()} for ${lead.fullName}${!converted ? `. This also converts the ${T.saleLead.toLowerCase()} to a ${T.saleBuyer.toLowerCase()}.` : '.'}`}
        actions={<><Button title="Back" variant="outline" flex disabled={convertingOffer} onPress={() => setOfferModal(false)} /><Button title={`Create ${T.saleOffer.toLowerCase()}`} flex loading={convertingOffer} disabled={!offerListingId || !offerAmount.trim()} onPress={convertToOffer} /></>}>
        <Dropdown
          label={T.saleListing}
          placeholder={`Choose the ${T.saleListing.toLowerCase()}`}
          selectedId={offerListingId}
          selectedLabel={offerListingSearch.selectedLabel}
          items={offerListingSearch.items}
          loading={offerListingSearch.loading}
          onSearchChange={offerListingSearch.setSearch}
          open={offerPickerOpen}
          onToggle={() => setOfferPickerOpen(!offerPickerOpen)}
          onSelect={(it) => { setOfferListingId(it._id); setOfferPickerOpen(false); }}
          required
          emptyText={`No available ${T.saleListings.toLowerCase()} found`}
        />
        <TextField label="Offer amount" required prefix="KES" value={offerAmount} onChangeText={setOfferAmount} keyboardType="decimal-pad" placeholder="0" />
        <DateField label="Valid until" value={offerValidity} onChange={setOfferValidity} optional />
      </Sheet>

      {/* Log activity sheet */}
      <Sheet visible={actModal} busy={savingAct} maxHeight={height * 0.9} title="Log activity" onClose={() => setActModal(false)}
        actions={<><Button title="Back" variant="outline" flex disabled={savingAct} onPress={() => setActModal(false)} /><Button title="Save activity" flex loading={savingAct} onPress={logActivity} /></>}>
        <View style={styles.group}>
          <FieldLabel label="Type" />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.chipRow}>
            {ACTIVITY_TYPES.map(t => <Chip key={t} label={humanize(t)} active={actType === t} onPress={() => setActType(t)} />)}
          </ScrollView>
        </View>
        <DateField label="Date" value={actDate} onChange={setActDate} required />
        <TextField label="Subject" value={actSubject} onChangeText={setActSubject} placeholder="Brief subject" />
        <TextField label="Notes" value={actNotes} onChangeText={setActNotes} placeholder="Details" multiline />
        <View style={styles.group}>
          <FieldLabel label="Outcome" />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.chipRow}>
            {ACTIVITY_OUTCOMES.map(o => <Chip key={o} label={humanize(o)} active={actOutcome === o} onPress={() => setActOutcome(o)} />)}
          </ScrollView>
        </View>
        <TextField label="Next action" value={nextAction} onChangeText={setNextAction} placeholder="e.g. Send site plan" />
        <DateField label="Next follow-up" value={nextDate} onChange={setNextDate} optional />
      </Sheet>
    </Screen>
  );
}

/** Square selectable chip. */
function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && !active && { backgroundColor: theme.color.pressed }]}
    >
      <Text style={[styles.chipTxt, active && styles.chipTxtActive]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

/** Bottom sheet with a title, optional message, scrolling body and a button row. */
function Sheet({ visible, busy, title, message, maxHeight, onClose, actions, children }: {
  visible: boolean; busy?: boolean; title: string; message?: string; maxHeight?: number;
  onClose: () => void; actions: ReactNode; children: ReactNode;
}) {
  const close = () => { if (!busy) onClose(); };
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={close} statusBarTranslucent>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={styles.backdrop} onPress={close} accessibilityLabel="Close" />
        <View style={[styles.sheet, maxHeight ? { maxHeight } : null]}>
          <View style={styles.grip} />
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={styles.sheetBody}>
            <Text style={theme.type.title}>{title}</Text>
            {message ? <Text style={styles.sheetMsg}>{message}</Text> : null}
            {children}
            <View style={styles.sheetActions}>{actions}</View>
          </ScrollView>
          <SheetFoot />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const { color, space, radius } = theme;
const styles = StyleSheet.create({
  scroll: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  notes:  { fontSize: 13.5, lineHeight: 20, color: color.textSecondary, paddingVertical: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  empty:  { fontSize: 13, color: color.textMuted, paddingVertical: space.md },
  err:    { fontSize: 13, color: tones.danger.fg, paddingVertical: space.md, lineHeight: 18 },

  headLink:    { flexDirection: 'row', alignItems: 'center', gap: 3 },
  headLinkTxt: { fontSize: 12, fontWeight: '700', color: color.primary },

  act:          { flexDirection: 'row', gap: space.md, paddingVertical: space.md },
  actTopBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  actIcon:      { width: 28, height: 28, borderRadius: radius.sm, backgroundColor: color.primaryTint, alignItems: 'center', justifyContent: 'center' },
  actHead:      { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm },
  actType:      { fontSize: 13, fontWeight: '700', color: color.text },
  actDate:      { fontSize: 11.5, color: color.textMuted },
  actSubject:   { fontSize: 13.5, fontWeight: '600', color: color.text },
  actNotes:     { fontSize: 12.5, color: color.textSecondary, lineHeight: 18 },
  actNext:      { fontSize: 12, color: color.textMuted, marginTop: 2 },

  group:    { gap: 6 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chipRow:  { flexDirection: 'row', gap: space.sm },
  chip:          { height: 34, justifyContent: 'center', paddingHorizontal: space.md, borderRadius: radius.sm, borderWidth: 1, borderColor: color.border, backgroundColor: color.surface, maxWidth: 220 },
  chipActive:    { backgroundColor: color.primary, borderColor: color.primary },
  chipTxt:       { fontSize: 12.5, fontWeight: '600', color: color.textSecondary },
  chipTxtActive: { color: color.textInverse, fontWeight: '700' },

  backdrop:     { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)' },
  sheet:        { backgroundColor: color.surface, borderTopLeftRadius: radius.lg + 4, borderTopRightRadius: radius.lg + 4 },
  sheetBody:    { padding: space.lg, paddingBottom: space.xxl + 8, gap: space.md },
  grip:         { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: color.border, marginTop: space.sm },
  sheetMsg:     { fontSize: 13, lineHeight: 19, color: color.textMuted, marginTop: -space.xs },
  sheetActions: { flexDirection: 'row', gap: space.sm, marginTop: space.xs },
});

import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, RefreshControl, Linking, Image, KeyboardAvoidingView, Platform, useWindowDimensions } from 'react-native';
import Modal from '../../../../components/milik/Modal';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSelector } from 'react-redux';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import PhotoPicker from '../../../../components/ui/PhotoPicker';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SummaryHeader, Section, KeyValue, ActionBar, Button, ListRow, RowSeparator, ErrorState, TextField, FieldRow, FieldLabel, theme,
  SheetFoot,
} from '../../../../components/milik';
import { useApprovals } from '../../../../hooks/useApprovals';
import { useSaleSettings } from '../../../../hooks/useSaleSettings';
import { uploadDocument } from '../../../../utils/uploadDocument';
import { fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { DEAL_STATUS_STYLE, KYC_STATUSES, KYC_STATUS_STYLE, OFFER_STATUS_STYLE, humanize, refName, saleError } from '../../../../utils/sales';
import { API_BASE_URL } from '../../../../constants';
import type { RootState } from '../../../../redux/store';
import { milikAlert } from '../../../../components/milik/dialog';

type KycFile = { url: string; name?: string; size?: number; uploadedAt?: string };

type Buyer = {
  _id:            string;
  buyerNumber?:   string;
  fullName:       string;
  idNumber?:      string;
  phone?:         string;
  email?:         string;
  address?:       string;
  nationality?:   string;
  source?:        string;
  kycStatus:      string;
  kycFiles?:      KycFile[];
  notes?:         string;
  assignedAgent?: { _id?: string; fullName?: string } | null;
};

type Agent = { _id: string; fullName: string; agentNumber?: string };

type OfferTeaser = { _id: string; offerNumber?: string; offerAmount: number; status: string };
type DealTeaser   = { _id: string; dealNumber?: string; agreedPrice: number; status: string };

export default function BuyerDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { height } = useWindowDimensions();
  const { terms: T } = useSaleSettings();
  const { can } = useApprovals();
  const authToken = useSelector((s: RootState) => s.auth.token);

  const [buyer,      setBuyer]      = useState<Buyer | null>(null);
  const [offers,     setOffers]     = useState<OfferTeaser[]>([]);
  const [deals,      setDeals]      = useState<DealTeaser[]>([]);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const [docBusy,    setDocBusy]    = useState(false);
  const reqRef = useRef(0);
  const termRef = useRef(T);
  termRef.current = T;

  // Edit sheet
  const [editModal,  setEditModal]  = useState(false);
  const [agents,     setAgents]     = useState<Agent[]>([]);
  const [fFullName,  setFFullName]  = useState('');
  const [fIdNumber,  setFIdNumber]  = useState('');
  const [fPhone,     setFPhone]     = useState('');
  const [fEmail,     setFEmail]     = useState('');
  const [fAddress,   setFAddress]   = useState('');
  const [fNotes,     setFNotes]     = useState('');
  const [fKyc,       setFKyc]       = useState('pending');
  const [fAgent,     setFAgent]     = useState<string>('');
  const [fReason,    setFReason]    = useState('');
  const [saving,     setSaving]     = useState(false);

  // SMS sheet
  const [smsModal,  setSmsModal]  = useState(false);
  const [smsBody,   setSmsBody]   = useState('');
  const [sendingSms, setSendingSms] = useState(false);

  // Email sheet
  const [emailModal,   setEmailModal]   = useState(false);
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody,     setEmailBody]   = useState('');
  const [sendingEmail, setSendingEmail] = useState(false);

  const busyRef = useRef(false);

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent') => {
    const rid = ++reqRef.current;
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    const [b, o, d] = await Promise.allSettled([
      api.get(`/sale/buyers/${id}`),
      api.get('/sale/offers', { params: { buyerId: id, limit: 5 } }),
      api.get('/sale/deals', { params: { buyerId: id, limit: 5, includeCancelled: 'true' } }),
    ]);
    if (rid !== reqRef.current) return;
    if (b.status === 'fulfilled') { setBuyer(b.value.data); setError(null); }
    else setError(saleError(b.reason, `Could not load this ${termRef.current.saleBuyer.toLowerCase()}.`));
    if (o.status === 'fulfilled') setOffers(Array.isArray(o.value.data?.data) ? o.value.data.data : []);
    if (d.status === 'fulfilled') setDeals(Array.isArray(d.value.data?.data) ? d.value.data.data : []);
    setLoading(false);
    setRefreshing(false);
  }, [id]);

  useEffect(() => { load('initial'); }, [load]);

  const openEdit = () => {
    if (!buyer) return;
    setFFullName(buyer.fullName || '');
    setFIdNumber(buyer.idNumber || '');
    setFPhone(buyer.phone || '');
    setFEmail(buyer.email || '');
    setFAddress(buyer.address || '');
    setFNotes(buyer.notes || '');
    setFKyc(buyer.kycStatus || 'pending');
    setFAgent(buyer.assignedAgent?._id || '');
    setFReason('');
    setEditModal(true);
    if (!agents.length) {
      api.get('/sale/agents', { params: { limit: 200 } })
        .then(({ data }) => setAgents(Array.isArray(data?.data) ? data.data : []))
        .catch(() => {}); // a scoped agent 403s here — just means no reassignment picker, fine
    }
  };

  const saveEdit = async () => {
    if (busyRef.current || !buyer) return;
    if (!fFullName.trim()) { milikAlert('Missing name', 'Full name is required.'); return; }
    busyRef.current = true; setSaving(true);
    try {
      const body: Record<string, unknown> = {
        fullName: fFullName.trim(), idNumber: fIdNumber.trim(), phone: fPhone.trim(),
        email: fEmail.trim(), address: fAddress.trim(), notes: fNotes.trim(), kycStatus: fKyc,
      };
      const currentAgent = buyer.assignedAgent?._id || '';
      if (fAgent !== currentAgent) {
        body.assignedAgent = fAgent || null;
        if (currentAgent) body.assignmentReason = fReason.trim();
      }
      await api.put(`/sale/buyers/${id}`, body);
      setEditModal(false);
      await load('silent');
    } catch (err) {
      milikAlert('Not saved', saleError(err, `Failed to update this ${T.saleBuyer.toLowerCase()}.`));
    } finally { busyRef.current = false; setSaving(false); }
  };

  const addDocs = async (uris: string[]) => {
    setDocBusy(true);
    try {
      // Sequential, not parallel — the server pushes onto the same document and saves,
      // so concurrent requests could race and lose a file.
      for (const uri of uris) {
        const res = await uploadDocument(`/sale/buyers/${id}/documents`, uri, { fieldName: 'documents' });
        if (Array.isArray(res?.documents)) {
          setBuyer(prev => (prev ? { ...prev, kycFiles: res.documents } : prev));
        }
      }
    } catch (err) {
      milikAlert('Not uploaded', saleError(err, 'Failed to upload the document.'));
    } finally { setDocBusy(false); }
  };

  const removeDoc = async (url: string) => {
    setDocBusy(true);
    try {
      const { data } = await api.delete(`/sale/buyers/${id}/documents`, { data: { url } });
      setBuyer(prev => (prev ? { ...prev, kycFiles: Array.isArray(data?.documents) ? data.documents : prev.kycFiles } : prev));
    } catch (err) {
      milikAlert('Not removed', saleError(err, 'Failed to remove this document.'));
    } finally { setDocBusy(false); }
  };

  const sendSms = async () => {
    if (busyRef.current || !smsBody.trim()) return;
    busyRef.current = true; setSendingSms(true);
    try {
      await api.post(`/sale/buyers/${id}/sms`, { body: smsBody.trim() });
      setSmsModal(false); setSmsBody('');
      milikAlert('Sent', 'SMS sent.');
    } catch (err) {
      milikAlert('Not sent', saleError(err, 'Failed to send the SMS.'));
    } finally { busyRef.current = false; setSendingSms(false); }
  };

  const sendEmail = async () => {
    if (busyRef.current || !emailSubject.trim() || !emailBody.trim()) return;
    busyRef.current = true; setSendingEmail(true);
    try {
      await api.post(`/sale/buyers/${id}/email`, { subject: emailSubject.trim(), body: emailBody.trim() });
      setEmailModal(false); setEmailSubject(''); setEmailBody('');
      milikAlert('Sent', 'Email sent.');
    } catch (err) {
      milikAlert('Not sent', saleError(err, 'Failed to send the email.'));
    } finally { busyRef.current = false; setSendingEmail(false); }
  };

  if (loading && !buyer) return <MilikLoader fullscreen />;
  if (!buyer) {
    return <Screen><ErrorState message={error || `Could not load this ${T.saleBuyer.toLowerCase()}.`} onRetry={() => load('initial')} /></Screen>;
  }

  const sc = KYC_STATUS_STYLE[buyer.kycStatus] ?? KYC_STATUS_STYLE.pending;
  const agentName = refName(buyer.assignedAgent, 'fullName');
  const kycFiles = buyer.kycFiles ?? [];
  const reassigning = fAgent !== (buyer.assignedAgent?._id || '') && !!(buyer.assignedAgent?._id);
  const canEdit = can('sale-buyers', 'update', 'propertySale');
  const phone = buyer.phone;

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
      >
        {error ? <View style={{ marginHorizontal: -space.lg }}><ErrorBanner message={error} onRetry={() => load('refresh')} /></View> : null}

        <SummaryHeader
          overline={buyer.buyerNumber}
          title={buyer.fullName}
          subtitle={agentName ? `${T.saleAgent}: ${agentName}` : undefined}
          status={`KYC ${sc.label.toLowerCase()}`}
          statusTone={sc.tone}
        />

        <Section title="Contact">
          <KeyValue label="Phone" value={phone} onPress={phone ? () => Linking.openURL(`tel:${phone.replace(/[^\d+]/g, '')}`).catch(() => {}) : undefined} />
          <KeyValue label="Email" value={buyer.email} onPress={buyer.email ? () => Linking.openURL(`mailto:${buyer.email}`).catch(() => {}) : undefined} />
          <KeyValue label="Address" value={buyer.address} last />
          {!phone && !buyer.email && !buyer.address ? <Text style={styles.empty}>No contact details yet.</Text> : null}
        </Section>

        <Section title="Details">
          <KeyValue label="ID / passport" value={buyer.idNumber} />
          <KeyValue label="Nationality" value={buyer.nationality} />
          <KeyValue label="Source" value={buyer.source ? humanize(buyer.source) : ''} />
          <KeyValue label={T.saleAgent} value={agentName || 'Unassigned'} last={!buyer.notes} />
          {buyer.notes ? <Text style={styles.note}><Text style={styles.noteLabel}>Notes  </Text>{buyer.notes}</Text> : null}
        </Section>

        <Section title="KYC documents" right={<Text style={styles.count}>{kycFiles.length} of 10</Text>}>
          <View style={styles.body}>
            {kycFiles.length > 0 ? (
              <View style={styles.photoGrid}>
                {kycFiles.map(f => {
                  const uri = f.url.startsWith('http') ? f.url : `${API_BASE_URL}${f.url}`;
                  return (
                    <View key={f.url} style={styles.photoWrap}>
                      <Image source={{ uri, headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined }} style={styles.photo} />
                      {!docBusy && canEdit ? (
                        <Pressable style={styles.photoRemove} onPress={() => removeDoc(f.url)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Remove document">
                          <Ionicons name="close" size={14} color={theme.color.textInverse} />
                        </Pressable>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            ) : !canEdit ? <Text style={styles.muted}>No documents yet.</Text> : null}
            {canEdit ? <PhotoPicker images={[]} onAdd={addDocs} max={Math.max(0, 10 - kycFiles.length)} label="" busy={docBusy} /> : null}
          </View>
        </Section>

        {(offers.length > 0 || deals.length > 0) ? (
          <Section title={`${T.saleOffers} and ${T.saleDeals.toLowerCase()}`} padded={false}>
            {offers.map((o, i) => {
              const st = OFFER_STATUS_STYLE[o.status];
              return (
                <View key={o._id}>
                  {i > 0 ? <RowSeparator /> : null}
                  <ListRow
                    leadingIcon="pricetag-outline"
                    title={o.offerNumber || T.saleOffer}
                    amount={fmtKES(o.offerAmount)}
                    statusLabel={st?.label ?? humanize(o.status)}
                    statusTone={st?.tone ?? 'neutral'}
                    onPress={() => router.push(`/sales/offers/${o._id}` as any)}
                  />
                </View>
              );
            })}
            {deals.map((d, i) => {
              const st = DEAL_STATUS_STYLE[d.status];
              return (
                <View key={d._id}>
                  {i > 0 || offers.length > 0 ? <RowSeparator /> : null}
                  <ListRow
                    leadingIcon="briefcase-outline"
                    title={d.dealNumber || T.saleDeal}
                    amount={fmtKES(d.agreedPrice)}
                    statusLabel={st?.label ?? humanize(d.status)}
                    statusTone={st?.tone ?? 'neutral'}
                    onPress={() => router.push(`/sales/deals/${d._id}` as any)}
                  />
                </View>
              );
            })}
          </Section>
        ) : null}
      </ScrollView>

      <ActionBar>
        <Button title="SMS" icon="chatbubble-outline" variant="outline" flex onPress={() => setSmsModal(true)} />
        <Button title="Email" icon="mail-outline" variant="outline" flex onPress={() => setEmailModal(true)} />
        {canEdit ? <Button title="Edit" icon="create-outline" flex onPress={openEdit} /> : null}
      </ActionBar>

      {/* Edit */}
      <Sheet visible={editModal} busy={saving} maxHeight={height * 0.9} title={`Edit ${T.saleBuyer.toLowerCase()}`} onClose={() => setEditModal(false)}
        actions={<><Button title="Back" variant="outline" flex disabled={saving} onPress={() => setEditModal(false)} /><Button title="Save" flex loading={saving} onPress={saveEdit} /></>}>
        <TextField label="Full name" required value={fFullName} onChangeText={setFFullName} autoCapitalize="words" />
        <FieldRow>
          <TextField label="ID / passport" value={fIdNumber} onChangeText={setFIdNumber} autoCapitalize="characters" />
          <TextField label="Phone" value={fPhone} onChangeText={setFPhone} keyboardType="phone-pad" />
        </FieldRow>
        <TextField label="Email" value={fEmail} onChangeText={setFEmail} keyboardType="email-address" autoCapitalize="none" />
        <TextField label="Address" value={fAddress} onChangeText={setFAddress} />
        <View style={{ gap: space.sm }}>
          <FieldLabel label="KYC status" />
          <View style={styles.chipWrap}>
            {KYC_STATUSES.map(s => <Chip key={s} label={KYC_STATUS_STYLE[s].label} active={fKyc === s} onPress={() => setFKyc(s)} />)}
          </View>
        </View>
        {agents.length > 0 ? (
          <View style={{ gap: space.sm }}>
            <FieldLabel label={T.saleAgent} />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }} contentContainerStyle={{ gap: space.sm }}>
              <Chip label="Unassigned" active={!fAgent} onPress={() => setFAgent('')} />
              {agents.map(a => <Chip key={a._id} label={a.fullName} active={fAgent === a._id} onPress={() => setFAgent(a._id)} />)}
            </ScrollView>
          </View>
        ) : null}
        {agents.length > 0 && reassigning ? (
          <TextField label="Reason for reassignment" value={fReason} onChangeText={setFReason} placeholder="Required when moving between agents" />
        ) : null}
        <TextField label="Notes" value={fNotes} onChangeText={setFNotes} multiline />
      </Sheet>

      {/* SMS */}
      <Sheet visible={smsModal} busy={sendingSms} title="Send SMS" message={`To ${buyer.phone || 'this buyer’s registered number'}`} onClose={() => setSmsModal(false)}
        actions={<><Button title="Back" variant="outline" flex disabled={sendingSms} onPress={() => setSmsModal(false)} /><Button title="Send" icon="send-outline" flex loading={sendingSms} disabled={!smsBody.trim()} onPress={sendSms} /></>}>
        <TextField value={smsBody} onChangeText={setSmsBody} placeholder="Message" multiline autoFocus />
      </Sheet>

      {/* Email */}
      <Sheet visible={emailModal} busy={sendingEmail} maxHeight={height * 0.85} title="Send email" message={`To ${buyer.email || 'this buyer’s registered address'}`} onClose={() => setEmailModal(false)}
        actions={<><Button title="Back" variant="outline" flex disabled={sendingEmail} onPress={() => setEmailModal(false)} /><Button title="Send" icon="send-outline" flex loading={sendingEmail} disabled={!emailSubject.trim() || !emailBody.trim()} onPress={sendEmail} /></>}>
        <TextField label="Subject" required value={emailSubject} onChangeText={setEmailSubject} />
        <TextField label="Message" required value={emailBody} onChangeText={setEmailBody} placeholder="Message" multiline />
      </Sheet>
    </Screen>
  );
}

/** Bottom sheet with a title, optional message, scrolling body and a button row. */
function Sheet({ visible, busy, maxHeight, title, message, onClose, actions, children }: {
  visible: boolean; busy?: boolean; maxHeight?: number; title: string; message?: string;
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

const { color, space, radius } = theme;
const styles = StyleSheet.create({
  scroll:    { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:      { paddingVertical: space.md, gap: space.md },
  note:      { fontSize: 13.5, lineHeight: 20, color: color.textSecondary, paddingVertical: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  noteLabel: { fontSize: 13, color: color.textMuted },
  muted:     { fontSize: 13, color: color.textMuted },
  empty:     { fontSize: 13, color: color.textMuted, paddingVertical: space.md },
  count:     { fontSize: 12, color: color.textMuted, fontVariant: ['tabular-nums'] },

  photoGrid:   { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  photoWrap:   { width: 76, height: 76 },
  photo:       { width: '100%', height: '100%', borderRadius: radius.md, backgroundColor: color.surfaceAlt },
  photoRemove: { position: 'absolute', top: 4, right: 4, width: 22, height: 22, borderRadius: 11, backgroundColor: 'rgba(15,23,42,0.65)', alignItems: 'center', justifyContent: 'center' },

  chipWrap:      { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip:          { height: 34, justifyContent: 'center', paddingHorizontal: space.md, borderRadius: radius.sm, borderWidth: 1, borderColor: color.border, backgroundColor: color.surface },
  chipActive:    { backgroundColor: color.primary, borderColor: color.primary },
  chipTxt:       { fontSize: 12.5, fontWeight: '600', color: color.textSecondary },
  chipTxtActive: { color: color.textInverse, fontWeight: '700' },

  backdrop:     { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)' },
  sheet:        { backgroundColor: color.surface, borderTopLeftRadius: radius.lg + 4, borderTopRightRadius: radius.lg + 4, maxHeight: '90%' },
  sheetBody:    { padding: space.lg, paddingBottom: space.xxl + 8, gap: space.md },
  grip:         { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: color.border, marginTop: space.sm },
  sheetMsg:     { fontSize: 13, lineHeight: 19, color: color.textMuted, marginTop: -space.xs },
  sheetActions: { flexDirection: 'row', gap: space.sm, marginTop: space.xs },
});

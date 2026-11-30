import { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl,
  ActivityIndicator, Alert, TextInput, Modal, Linking, Image,
  KeyboardAvoidingView, Platform, useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSelector } from 'react-redux';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import PhotoPicker from '../../../../components/ui/PhotoPicker';
import { ErrorBanner, ErrorState } from '../../../../components/ui/PmsStates';
import { useSaleSettings } from '../../../../hooks/useSaleSettings';
import { uploadDocument } from '../../../../utils/uploadDocument';
import { fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { KYC_STATUSES, KYC_STATUS_STYLE, SBG, SC, humanize, refName, saleError } from '../../../../utils/sales';
import { API_BASE_URL } from '../../../../constants';
import type { RootState } from '../../../../redux/store';

type Icon = React.ComponentProps<typeof Ionicons>['name'];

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
    if (!fFullName.trim()) { Alert.alert('Missing name', 'Full name is required.'); return; }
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
      Alert.alert('Not saved', saleError(err, `Failed to update this ${T.saleBuyer.toLowerCase()}.`));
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
      Alert.alert('Not uploaded', saleError(err, 'Failed to upload the document.'));
    } finally { setDocBusy(false); }
  };

  const removeDoc = async (url: string) => {
    setDocBusy(true);
    try {
      const { data } = await api.delete(`/sale/buyers/${id}/documents`, { data: { url } });
      setBuyer(prev => (prev ? { ...prev, kycFiles: Array.isArray(data?.documents) ? data.documents : prev.kycFiles } : prev));
    } catch (err) {
      Alert.alert('Not removed', saleError(err, 'Failed to remove this document.'));
    } finally { setDocBusy(false); }
  };

  const sendSms = async () => {
    if (busyRef.current || !smsBody.trim()) return;
    busyRef.current = true; setSendingSms(true);
    try {
      await api.post(`/sale/buyers/${id}/sms`, { body: smsBody.trim() });
      setSmsModal(false); setSmsBody('');
      Alert.alert('Sent', 'SMS sent.');
    } catch (err) {
      Alert.alert('Not sent', saleError(err, 'Failed to send the SMS.'));
    } finally { busyRef.current = false; setSendingSms(false); }
  };

  const sendEmail = async () => {
    if (busyRef.current || !emailSubject.trim() || !emailBody.trim()) return;
    busyRef.current = true; setSendingEmail(true);
    try {
      await api.post(`/sale/buyers/${id}/email`, { subject: emailSubject.trim(), body: emailBody.trim() });
      setEmailModal(false); setEmailSubject(''); setEmailBody('');
      Alert.alert('Sent', 'Email sent.');
    } catch (err) {
      Alert.alert('Not sent', saleError(err, 'Failed to send the email.'));
    } finally { busyRef.current = false; setSendingEmail(false); }
  };

  if (loading && !buyer) return <MilikLoader fullscreen />;
  if (!buyer) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <ErrorState message={error || `Could not load this ${T.saleBuyer.toLowerCase()}.`} onRetry={() => load('initial')} />
      </SafeAreaView>
    );
  }

  const sc = KYC_STATUS_STYLE[buyer.kycStatus] ?? KYC_STATUS_STYLE.pending;
  const agentName = refName(buyer.assignedAgent, 'fullName');
  const kycFiles = buyer.kycFiles ?? [];
  const reassigning = fAgent !== (buyer.assignedAgent?._id || '') && !!(buyer.assignedAgent?._id);

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={SC} />}
      >
        {error ? <View style={{ marginHorizontal: -16 }}><ErrorBanner message={error} onRetry={() => load('refresh')} /></View> : null}

        <View style={styles.hero}>
          <View style={styles.heroTop}>
            <View style={{ flex: 1 }}>
              {buyer.buyerNumber ? <Text style={styles.heroNum}>{buyer.buyerNumber}</Text> : null}
              <Text style={styles.heroName}>{buyer.fullName}</Text>
            </View>
            <View style={[styles.badge, { backgroundColor: '#fff' }]}>
              <Text style={[styles.badgeTxt, { color: sc.color }]}>{sc.label}</Text>
            </View>
          </View>
          <View style={styles.heroContacts}>
            {buyer.phone ? (
              <TouchableOpacity style={styles.heroContactRow} onPress={() => Linking.openURL(`tel:${buyer.phone!.replace(/[^\d+]/g, '')}`).catch(() => {})} activeOpacity={0.7}>
                <Ionicons name="call-outline" size={13} color="rgba(255,255,255,0.7)" />
                <Text style={styles.heroContactTxt}>{buyer.phone}</Text>
              </TouchableOpacity>
            ) : null}
            {buyer.email ? (
              <TouchableOpacity style={styles.heroContactRow} onPress={() => Linking.openURL(`mailto:${buyer.email}`).catch(() => {})} activeOpacity={0.7}>
                <Ionicons name="mail-outline" size={13} color="rgba(255,255,255,0.7)" />
                <Text style={styles.heroContactTxt}>{buyer.email}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionLabel}>DETAILS</Text>
          {buyer.idNumber ? <InfoRow icon="card-outline" label="ID / Passport" value={buyer.idNumber} /> : null}
          {buyer.nationality ? <InfoRow icon="flag-outline" label="Nationality" value={buyer.nationality} /> : null}
          {buyer.source ? <InfoRow icon="megaphone-outline" label="Source" value={humanize(buyer.source)} /> : null}
          {buyer.address ? <InfoRow icon="location-outline" label="Address" value={buyer.address} /> : null}
          {agentName ? <InfoRow icon="person-outline" label={T.saleAgent} value={agentName} /> : null}
          {buyer.notes ? <InfoRow icon="document-text-outline" label="Notes" value={buyer.notes} /> : null}
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionLabel}>KYC DOCUMENTS</Text>
          {kycFiles.length > 0 ? (
            <View style={styles.photoGrid}>
              {kycFiles.map(f => {
                const uri = f.url.startsWith('http') ? f.url : `${API_BASE_URL}${f.url}`;
                return (
                  <View key={f.url} style={styles.photoWrap}>
                    <Image
                      source={{ uri, headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined }}
                      style={styles.photo}
                    />
                    {!docBusy ? (
                      <TouchableOpacity
                        style={styles.photoRemove}
                        onPress={() => removeDoc(f.url)}
                        hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                      >
                        <Ionicons name="close-circle" size={20} color="#DC2626" />
                      </TouchableOpacity>
                    ) : null}
                  </View>
                );
              })}
            </View>
          ) : null}
          <PhotoPicker images={[]} onAdd={addDocs} max={Math.max(0, 10 - kycFiles.length)} label="" busy={docBusy} />
        </View>

        {(offers.length > 0 || deals.length > 0) ? (
          <View style={styles.card}>
            <Text style={styles.sectionLabel}>{T.saleOffers.toUpperCase()} &amp; {T.saleDeals.toUpperCase()}</Text>
            {offers.map(o => (
              <TouchableOpacity key={o._id} style={styles.linkRow} onPress={() => router.push(`/sales/offers/${o._id}` as any)} activeOpacity={0.7}>
                <Ionicons name="pricetag-outline" size={14} color={SC} />
                <Text style={styles.linkTxt} numberOfLines={1}>{o.offerNumber || T.saleOffer} · {fmtKES(o.offerAmount)} · {humanize(o.status)}</Text>
                <Ionicons name="chevron-forward" size={14} color="#CBD5E1" />
              </TouchableOpacity>
            ))}
            {deals.map(d => (
              <TouchableOpacity key={d._id} style={styles.linkRow} onPress={() => router.push(`/sales/deals/${d._id}` as any)} activeOpacity={0.7}>
                <Ionicons name="briefcase-outline" size={14} color={SC} />
                <Text style={styles.linkTxt} numberOfLines={1}>{d.dealNumber || T.saleDeal} · {fmtKES(d.agreedPrice)} · {humanize(d.status)}</Text>
                <Ionicons name="chevron-forward" size={14} color="#CBD5E1" />
              </TouchableOpacity>
            ))}
          </View>
        ) : null}
      </ScrollView>

      <View style={styles.actionsWrap}>
        <TouchableOpacity style={[styles.actionBtn, styles.actionBtnSecondary]} onPress={() => setSmsModal(true)} activeOpacity={0.85}>
          <Ionicons name="chatbubble-outline" size={16} color={SC} />
          <Text style={[styles.actionTxt, styles.actionTxtSecondary]}>SMS</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.actionBtn, styles.actionBtnSecondary]} onPress={() => setEmailModal(true)} activeOpacity={0.85}>
          <Ionicons name="mail-outline" size={16} color={SC} />
          <Text style={[styles.actionTxt, styles.actionTxtSecondary]}>Email</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.actionBtn} onPress={openEdit} activeOpacity={0.85}>
          <Ionicons name="create-outline" size={16} color="#fff" />
          <Text style={styles.actionTxt}>Edit</Text>
        </TouchableOpacity>
      </View>

      {/* Edit sheet */}
      <Modal visible={editModal} animationType="slide" transparent onRequestClose={() => !saving && setEditModal(false)}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={() => !saving && setEditModal(false)} />
          <View style={[styles.sheet, { maxHeight: height * 0.9 }]}>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <Text style={styles.sheetTitle}>Edit {T.saleBuyer.toLowerCase()}</Text>

              <Text style={styles.label}>Full name</Text>
              <TextInput style={[styles.input, { marginBottom: 10 }]} value={fFullName} onChangeText={setFFullName} placeholderTextColor="#94A3B8" />

              <Text style={styles.label}>ID / Passport</Text>
              <TextInput style={[styles.input, { marginBottom: 10 }]} value={fIdNumber} onChangeText={setFIdNumber} placeholderTextColor="#94A3B8" autoCapitalize="characters" />

              <Text style={styles.label}>Phone</Text>
              <TextInput style={[styles.input, { marginBottom: 10 }]} value={fPhone} onChangeText={setFPhone} keyboardType="phone-pad" placeholderTextColor="#94A3B8" />

              <Text style={styles.label}>Email</Text>
              <TextInput style={[styles.input, { marginBottom: 10 }]} value={fEmail} onChangeText={setFEmail} keyboardType="email-address" autoCapitalize="none" placeholderTextColor="#94A3B8" />

              <Text style={styles.label}>Address</Text>
              <TextInput style={[styles.input, { marginBottom: 10 }]} value={fAddress} onChangeText={setFAddress} placeholderTextColor="#94A3B8" />

              <Text style={styles.label}>KYC status</Text>
              <View style={styles.chipWrap}>
                {KYC_STATUSES.map(s => (
                  <TouchableOpacity key={s} style={[styles.chip, fKyc === s && styles.chipActive]} onPress={() => setFKyc(s)}>
                    <Text style={[styles.chipTxt, fKyc === s && styles.chipTxtActive]}>{KYC_STATUS_STYLE[s].label}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              {agents.length > 0 ? (
                <>
                  <Text style={styles.label}>{T.saleAgent}</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ marginBottom: 10, flexGrow: 0 }}>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <TouchableOpacity style={[styles.chip, !fAgent && styles.chipActive]} onPress={() => setFAgent('')}>
                        <Text style={[styles.chipTxt, !fAgent && styles.chipTxtActive]}>Unassigned</Text>
                      </TouchableOpacity>
                      {agents.map(a => (
                        <TouchableOpacity key={a._id} style={[styles.chip, fAgent === a._id && styles.chipActive]} onPress={() => setFAgent(a._id)}>
                          <Text style={[styles.chipTxt, fAgent === a._id && styles.chipTxtActive]}>{a.fullName}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </ScrollView>
                  {reassigning ? (
                    <>
                      <Text style={styles.label}>Reason for reassignment</Text>
                      <TextInput style={[styles.input, { marginBottom: 10 }]} value={fReason} onChangeText={setFReason}
                        placeholder="Required when moving between agents" placeholderTextColor="#94A3B8" />
                    </>
                  ) : null}
                </>
              ) : null}

              <Text style={styles.label}>Notes</Text>
              <TextInput style={[styles.input, styles.textarea, { marginBottom: 14 }]} value={fNotes} onChangeText={setFNotes}
                multiline numberOfLines={3} textAlignVertical="top" placeholderTextColor="#94A3B8" />

              <TouchableOpacity style={[styles.submitBtn, saving && { opacity: 0.6 }]} onPress={saveEdit} disabled={saving} activeOpacity={0.85}>
                {saving ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.submitTxt}>Save</Text>}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* SMS sheet */}
      <Modal visible={smsModal} animationType="slide" transparent onRequestClose={() => !sendingSms && setSmsModal(false)}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={() => !sendingSms && setSmsModal(false)} />
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Send SMS</Text>
            <Text style={styles.sheetText}>To {buyer.phone || 'this buyer’s registered number'}</Text>
            <TextInput style={[styles.input, styles.textarea, { marginBottom: 14 }]} value={smsBody} onChangeText={setSmsBody}
              placeholder="Message..." placeholderTextColor="#94A3B8" multiline numberOfLines={4} textAlignVertical="top" />
            <TouchableOpacity style={[styles.submitBtn, (sendingSms || !smsBody.trim()) && { opacity: 0.6 }]} onPress={sendSms} disabled={sendingSms || !smsBody.trim()} activeOpacity={0.85}>
              {sendingSms ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.submitTxt}>Send</Text>}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Email sheet */}
      <Modal visible={emailModal} animationType="slide" transparent onRequestClose={() => !sendingEmail && setEmailModal(false)}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={() => !sendingEmail && setEmailModal(false)} />
          <View style={[styles.sheet, { maxHeight: height * 0.85 }]}>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <Text style={styles.sheetTitle}>Send Email</Text>
              <Text style={styles.sheetText}>To {buyer.email || 'this buyer’s registered address'}</Text>
              <Text style={styles.label}>Subject</Text>
              <TextInput style={[styles.input, { marginBottom: 10 }]} value={emailSubject} onChangeText={setEmailSubject} placeholderTextColor="#94A3B8" />
              <Text style={styles.label}>Message</Text>
              <TextInput style={[styles.input, styles.textarea, { marginBottom: 14 }]} value={emailBody} onChangeText={setEmailBody}
                placeholder="Message..." placeholderTextColor="#94A3B8" multiline numberOfLines={5} textAlignVertical="top" />
              <TouchableOpacity
                style={[styles.submitBtn, (sendingEmail || !emailSubject.trim() || !emailBody.trim()) && { opacity: 0.6 }]}
                onPress={sendEmail} disabled={sendingEmail || !emailSubject.trim() || !emailBody.trim()} activeOpacity={0.85}
              >
                {sendingEmail ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.submitTxt}>Send</Text>}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

function InfoRow({ icon, label, value }: { icon: Icon; label: string; value: string }) {
  return (
    <View style={styles.infoRow}>
      <Ionicons name={icon} size={14} color="#94A3B8" style={{ marginTop: 1 }} />
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe:   { flex: 1, backgroundColor: SBG },
  scroll: { padding: 16, gap: 14, paddingBottom: 32 },

  hero: {
    backgroundColor: SC, borderRadius: 18, padding: 20, gap: 12,
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2, shadowRadius: 8, elevation: 6,
  },
  heroTop:        { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  heroNum:        { fontSize: 10, fontWeight: '800', color: 'rgba(255,255,255,0.5)', letterSpacing: 0.8, marginBottom: 2 },
  heroName:       { fontSize: 22, fontWeight: '900', color: '#fff' },
  badge:          { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, alignSelf: 'flex-start', maxWidth: 140 },
  badgeTxt:       { fontSize: 11, fontWeight: '800' },
  heroContacts:   { gap: 8 },
  heroContactRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  heroContactTxt: { fontSize: 13, color: 'rgba(255,255,255,0.85)', fontWeight: '500' },

  card: { backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', padding: 16, gap: 10 },
  sectionLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1.2, color: '#94A3B8' },

  infoRow:   { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  infoLabel: { fontSize: 12, color: '#94A3B8', width: 96 },
  infoValue: { flex: 1, fontSize: 13, fontWeight: '600', color: '#0F172A' },

  photoGrid:   { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  photoWrap:   { width: 76, height: 76 },
  photo:       { width: '100%', height: '100%', borderRadius: 12, backgroundColor: '#F1F5F9' },
  photoRemove: { position: 'absolute', top: -6, right: -6, backgroundColor: '#fff', borderRadius: 10 },

  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#FFF7ED', borderRadius: 10, padding: 10 },
  linkTxt: { flex: 1, fontSize: 13, fontWeight: '600', color: '#0F172A' },

  actionsWrap: { flexDirection: 'row', gap: 8, borderTopWidth: 1, borderTopColor: '#E2E8F0', backgroundColor: '#fff', padding: 16 },
  actionBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: SC, borderRadius: 14, paddingVertical: 13,
  },
  actionBtnSecondary: { backgroundColor: '#fff', borderWidth: 1.5, borderColor: SC },
  actionTxt:          { fontSize: 13, fontWeight: '800', color: '#fff' },
  actionTxtSecondary: { color: SC },

  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 28 },
  sheetTitle: { fontSize: 18, fontWeight: '900', color: '#0F172A', marginBottom: 14 },
  sheetText:  { fontSize: 13, color: '#64748B', lineHeight: 19, marginBottom: 14 },
  label: { fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 6 },
  input: {
    backgroundColor: '#F8FAFC', borderRadius: 10, borderWidth: 1.5, borderColor: '#E2E8F0',
    paddingHorizontal: 12, paddingVertical: 11, fontSize: 14, color: '#0F172A',
  },
  textarea: { minHeight: 72, paddingTop: 11 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, backgroundColor: '#fff', borderWidth: 1.5, borderColor: '#E2E8F0' },
  chipActive:    { backgroundColor: SC + '15', borderColor: SC },
  chipTxt:       { fontSize: 12, fontWeight: '600', color: '#475569' },
  chipTxtActive: { color: SC, fontWeight: '700' },
  submitBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: SC, borderRadius: 14, paddingVertical: 14 },
  submitTxt: { fontSize: 15, fontWeight: '800', color: '#fff' },
});

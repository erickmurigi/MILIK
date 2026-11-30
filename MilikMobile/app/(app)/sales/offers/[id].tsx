import { useCallback, useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl,
  ActivityIndicator, Alert, TextInput, Modal, Linking,
  KeyboardAvoidingView, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { DateField } from '../../../../components/ui/DateField';
import { ErrorBanner, ErrorState } from '../../../../components/ui/PmsStates';
import { useSaleSettings } from '../../../../hooks/useSaleSettings';
import { fmtDate, fmtKES, todayISO } from '../../../../utils/pmsFormat';
import { SBG, SC, refName, saleError, OFFER_STATUS_STYLE, OFFER_TRANSITIONS } from '../../../../utils/sales';

const STATUS_STYLE = OFFER_STATUS_STYLE;

const TRANSITION_LABEL: Record<string, { label: string; color: string; icon: React.ComponentProps<typeof Ionicons>['name'] }> = {
  negotiating: { label: 'Counter Offer', color: '#EA580C', icon: 'swap-horizontal-outline' },
  accepted:    { label: 'Accept',        color: '#065F46', icon: 'checkmark-outline' },
  rejected:    { label: 'Reject',        color: '#DC2626', icon: 'close-outline' },
  expired:     { label: 'Mark Expired',  color: '#64748B', icon: 'time-outline' },
  withdrawn:   { label: 'Withdraw',      color: '#64748B', icon: 'arrow-undo-outline' },
};

type Offer = {
  _id:                    string;
  offerNumber?:           string;
  listing?:               { _id?: string; title?: string; listingNumber?: string; unitNumber?: string; location?: string; askingPrice?: number; approvedPrice?: number } | null;
  buyer?:                 { _id?: string; fullName?: string; buyerNumber?: string; phone?: string; email?: string } | null;
  agent?:                 { _id?: string; fullName?: string; phone?: string } | null;
  offerAmount:            number;
  counterOfferAmount?:    number | null;
  offerDate?:             string;
  validityDate?:          string | null;
  status:                 string;
  negotiationNotes?:      string;
  specialConditions?:     string;
  reservationAmount?:     number;
  reservationDate?:       string | null;
  reservationExpiryDate?: string | null;
  reservationPaymentStatus?: 'pending' | 'paid';
  reservationReleaseStatus?: 'held' | 'released' | 'forfeited';
  discountApprovedBy?:    unknown;
  discountApprovedAt?:    string | null;
  discountApprovedReason?: string;
};

export default function OfferDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { terms: T } = useSaleSettings();

  const [offer,      setOffer]      = useState<Offer | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const [acting,     setActing]     = useState(false);

  // Counter-offer modal
  const [counterModal, setCounterModal] = useState(false);
  const [counterAmount, setCounterAmount] = useState('');
  const [counterNotes, setCounterNotes] = useState('');

  // Approve-discount modal
  const [discountModal, setDiscountModal] = useState(false);
  const [discountReason, setDiscountReason] = useState('');

  // Reservation release modal
  const [releaseModal, setReleaseModal] = useState(false);

  // Reservation details edit
  const [resModal, setResModal] = useState(false);
  const [resAmount, setResAmount] = useState('');
  const [resExpiry, setResExpiry] = useState(todayISO());
  const [resPaid, setResPaid] = useState(false);
  const [resConditions, setResConditions] = useState('');

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent' = 'initial') => {
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    try {
      const { data } = await api.get(`/sale/offers/${id}`);
      setOffer(data);
      setError(null);
    } catch (err) {
      setError(saleError(err, 'Could not load this offer.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [id]);

  useEffect(() => { load('initial'); }, [load]);

  const applyStatus = async (status: string, body: Record<string, unknown> = {}) => {
    if (acting) return;
    setActing(true);
    try {
      await api.patch(`/sale/offers/${id}/status`, { status, ...body });
      await load('silent');
    } catch (err) {
      Alert.alert('Not updated', saleError(err, 'Failed to update this offer.'));
    } finally {
      setActing(false);
    }
  };

  const confirmSimple = (status: string) => {
    const t = TRANSITION_LABEL[status];
    Alert.alert(`${t?.label ?? status}?`, `Move this offer to "${STATUS_STYLE[status]?.label ?? status}"?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: t?.label ?? 'Confirm', onPress: () => applyStatus(status) },
    ]);
  };

  const openCounter = () => {
    setCounterAmount(offer?.counterOfferAmount ? String(offer.counterOfferAmount) : String(offer?.offerAmount ?? ''));
    setCounterNotes('');
    setCounterModal(true);
  };

  const submitCounter = async () => {
    const amt = Number(counterAmount);
    if (!Number.isFinite(amt) || amt < 0) { Alert.alert('Amount needed', 'Enter a valid counter-offer amount.'); return; }
    setCounterModal(false);
    await applyStatus('negotiating', { counterOfferAmount: amt, negotiationNotes: counterNotes.trim() || undefined });
  };

  const openDiscountModal = () => { setDiscountReason(''); setDiscountModal(true); };

  const submitDiscountApproval = async () => {
    if (!discountReason.trim()) { Alert.alert('Reason needed', 'Give a reason for approving this discount.'); return; }
    setActing(true);
    try {
      await api.patch(`/sale/offers/${id}/approve-discount`, { reason: discountReason.trim() });
      setDiscountModal(false);
      await load('silent');
    } catch (err) {
      Alert.alert('Not approved', saleError(err, 'Failed to approve the discount.'));
    } finally {
      setActing(false);
    }
  };

  const submitRelease = async (outcome: 'released' | 'forfeited') => {
    setReleaseModal(false);
    setActing(true);
    try {
      await api.patch(`/sale/offers/${id}/reservation`, { outcome });
      await load('silent');
    } catch (err) {
      Alert.alert('Not updated', saleError(err, 'Failed to update the reservation.'));
    } finally {
      setActing(false);
    }
  };

  const openResModal = () => {
    setResAmount(String(offer?.reservationAmount ?? ''));
    setResExpiry(offer?.reservationExpiryDate ? offer.reservationExpiryDate.slice(0, 10) : todayISO());
    setResPaid(offer?.reservationPaymentStatus === 'paid');
    setResConditions(offer?.specialConditions ?? '');
    setResModal(true);
  };

  const submitResDetails = async () => {
    setActing(true);
    try {
      await api.patch(`/sale/offers/${id}/reservation-details`, {
        reservationAmount: Number(resAmount) || 0,
        reservationExpiryDate: resExpiry || null,
        reservationPaymentStatus: resPaid ? 'paid' : 'pending',
        specialConditions: resConditions.trim(),
      });
      setResModal(false);
      await load('silent');
    } catch (err) {
      Alert.alert('Not updated', saleError(err, 'Failed to update the reservation details.'));
    } finally {
      setActing(false);
    }
  };

  const convertToDeal = () => {
    Alert.alert(`Create ${T.saleDeal}?`, `Create a ${T.saleDeal.toLowerCase()} from this accepted offer.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Create',
        onPress: async () => {
          setActing(true);
          try {
            const { data } = await api.post(`/sale/deals/from-offer/${id}`, {});
            router.replace(`/sales/deals/${data._id}` as any);
          } catch (err) {
            Alert.alert('Not created', saleError(err, `Failed to create the ${T.saleDeal.toLowerCase()}.`));
          } finally {
            setActing(false);
          }
        },
      },
    ]);
  };

  const deleteOffer = () => {
    Alert.alert('Delete offer?', 'This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => {
          setActing(true);
          try {
            await api.delete(`/sale/offers/${id}`);
            router.back();
          } catch (err) {
            Alert.alert('Not deleted', saleError(err, 'Failed to delete this offer.'));
            setActing(false);
          }
        },
      },
    ]);
  };

  if (loading && !offer) return <MilikLoader fullscreen />;
  if (!offer) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <ErrorState message={error || 'Could not load this offer.'} onRetry={() => load('initial')} />
      </SafeAreaView>
    );
  }

  const sc = STATUS_STYLE[offer.status] ?? STATUS_STYLE.pending;
  const allowed = OFFER_TRANSITIONS[offer.status] ?? [];
  const isAccepted = offer.status === 'accepted';
  const canApproveDiscount = ['pending', 'negotiating'].includes(offer.status);
  const canDelete = offer.status !== 'accepted';
  const canReleaseReservation = isAccepted && offer.reservationReleaseStatus === 'held';
  const phone = offer.buyer?.phone;

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={SC} />}
      >
        {error ? <View style={{ marginHorizontal: -16 }}><ErrorBanner message={error} onRetry={() => load('refresh')} /></View> : null}

        {/* Hero */}
        <View style={styles.hero}>
          <View style={styles.heroTop}>
            <View style={{ flex: 1 }}>
              {offer.offerNumber ? <Text style={styles.heroNum}>{offer.offerNumber}</Text> : null}
              <Text style={styles.heroListing} numberOfLines={2}>{refName(offer.listing, 'title', 'listingNumber') || '—'}</Text>
              {offer.listing?.location ? <Text style={styles.heroLoc} numberOfLines={1}>{offer.listing.location}</Text> : null}
            </View>
            <View style={[styles.badge, { backgroundColor: sc.color + '25' }]}>
              <Text style={[styles.badgeTxt, { color: sc.color }]}>{sc.label}</Text>
            </View>
          </View>

          <Text style={styles.heroLbl}>Offer amount</Text>
          <Text style={styles.heroPrice} numberOfLines={1} adjustsFontSizeToFit>{fmtKES(offer.offerAmount)}</Text>
          {offer.counterOfferAmount != null ? (
            <Text style={styles.heroCounter}>Counter: {fmtKES(offer.counterOfferAmount)}</Text>
          ) : null}
        </View>

        {/* Details */}
        <View style={styles.card}>
          <Text style={styles.sectionLabel}>DETAILS</Text>
          <InfoRow icon="person-outline" label={T.saleBuyer} value={refName(offer.buyer, 'fullName') || '—'} />
          {phone ? (
            <TouchableOpacity onPress={() => Linking.openURL(`tel:${phone.replace(/[^\d+]/g, '')}`).catch(() => {})} activeOpacity={0.7}>
              <InfoRow icon="call-outline" label="Phone" value={phone} link />
            </TouchableOpacity>
          ) : null}
          <InfoRow icon="briefcase-outline" label={T.saleAgent} value={refName(offer.agent, 'fullName') || '—'} />
          {offer.offerDate ? <InfoRow icon="calendar-outline" label="Offer date" value={fmtDate(offer.offerDate)} /> : null}
          {offer.validityDate ? <InfoRow icon="hourglass-outline" label="Valid until" value={fmtDate(offer.validityDate)} /> : null}
          {offer.negotiationNotes ? <InfoRow icon="chatbubble-ellipses-outline" label="Notes" value={offer.negotiationNotes} /> : null}
          {offer.specialConditions ? <InfoRow icon="document-text-outline" label="Conditions" value={offer.specialConditions} /> : null}
        </View>

        {/* Discount approval */}
        {offer.discountApprovedAt ? (
          <View style={styles.card}>
            <Text style={styles.sectionLabel}>DISCOUNT APPROVAL</Text>
            <InfoRow icon="checkmark-circle-outline" label="Approved" value={fmtDate(offer.discountApprovedAt)} />
            {offer.discountApprovedReason ? <InfoRow icon="document-text-outline" label="Reason" value={offer.discountApprovedReason} /> : null}
          </View>
        ) : canApproveDiscount ? (
          <TouchableOpacity style={styles.card} onPress={openDiscountModal} activeOpacity={0.8}>
            <View style={styles.rowBetween}>
              <Text style={styles.sectionLabel}>DISCOUNT APPROVAL</Text>
              <Ionicons name="chevron-forward" size={14} color="#94A3B8" />
            </View>
            <Text style={styles.linkHintTxt}>If this offer is below the approved selling price, approve the discount here before accepting.</Text>
          </TouchableOpacity>
        ) : null}

        {/* Reservation (only once accepted) */}
        {isAccepted ? (
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.sectionLabel}>RESERVATION</Text>
              <TouchableOpacity onPress={openResModal}>
                <Text style={styles.editLinkTxt}>Edit</Text>
              </TouchableOpacity>
            </View>
            <InfoRow icon="cash-outline" label="Amount" value={fmtKES(offer.reservationAmount || 0)} />
            {offer.reservationDate ? <InfoRow icon="calendar-outline" label="Started" value={fmtDate(offer.reservationDate)} /> : null}
            {offer.reservationExpiryDate ? <InfoRow icon="hourglass-outline" label="Expires" value={fmtDate(offer.reservationExpiryDate)} /> : null}
            <InfoRow icon="card-outline" label="Payment" value={offer.reservationPaymentStatus === 'paid' ? 'Paid' : 'Pending'} />
            <InfoRow
              icon="shield-checkmark-outline"
              label="Release"
              value={offer.reservationReleaseStatus === 'held' ? 'Held' : offer.reservationReleaseStatus === 'released' ? 'Released' : 'Forfeited'}
            />
            {canReleaseReservation ? (
              <TouchableOpacity style={styles.secondaryBtn} onPress={() => setReleaseModal(true)}>
                <Text style={styles.secondaryBtnTxt}>Release / Forfeit Reservation</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}

        {/* Convert to deal */}
        {isAccepted ? (
          <TouchableOpacity style={[styles.submitBtn, { marginTop: 0 }]} onPress={convertToDeal} disabled={acting} activeOpacity={0.85}>
            <Ionicons name="document-text-outline" size={18} color="#fff" />
            <Text style={styles.submitTxt}>Create {T.saleDeal}</Text>
          </TouchableOpacity>
        ) : null}

        {canDelete ? (
          <TouchableOpacity style={styles.deleteLinkBtn} onPress={deleteOffer} disabled={acting}>
            <Ionicons name="trash-outline" size={14} color="#DC2626" />
            <Text style={styles.deleteLinkTxt}>Delete Offer</Text>
          </TouchableOpacity>
        ) : null}
      </ScrollView>

      {/* Status action bar */}
      {allowed.length > 0 && (
        acting ? (
          <View style={styles.actionsWrap}><ActivityIndicator color={SC} /></View>
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.actionsWrap} contentContainerStyle={{ gap: 8 }}>
            {allowed.map(status => {
              const t = TRANSITION_LABEL[status];
              if (!t) return null;
              return (
                <TouchableOpacity
                  key={status}
                  style={[styles.actionBtn, { backgroundColor: t.color }]}
                  onPress={() => (status === 'negotiating' ? openCounter() : confirmSimple(status))}
                  activeOpacity={0.85}
                >
                  <Ionicons name={t.icon} size={16} color="#fff" />
                  <Text style={styles.actionTxt}>{t.label}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        )
      )}

      {/* Counter-offer modal */}
      <Modal visible={counterModal} transparent animationType="fade" onRequestClose={() => setCounterModal(false)}>
        <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Counter Offer</Text>
            <Text style={styles.label}>Counter amount (KES)</Text>
            <TextInput style={styles.modalInputSingle} value={counterAmount} onChangeText={setCounterAmount}
              placeholder="0.00" placeholderTextColor="#94A3B8" keyboardType="decimal-pad" autoFocus />
            <Text style={styles.label}>Notes</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="Negotiation notes (optional)"
              placeholderTextColor="#94A3B8"
              value={counterNotes}
              onChangeText={setCounterNotes}
              multiline numberOfLines={3} textAlignVertical="top"
            />
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.modalCancelBtn} onPress={() => setCounterModal(false)}>
                <Text style={styles.modalCancelTxt}>Back</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.modalSaveBtn} onPress={submitCounter}>
                <Text style={styles.modalSaveTxt}>Send Counter</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Approve discount modal */}
      <Modal visible={discountModal} transparent animationType="fade" onRequestClose={() => setDiscountModal(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Approve Discount</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="Reason (required)"
              placeholderTextColor="#94A3B8"
              value={discountReason}
              onChangeText={setDiscountReason}
              multiline numberOfLines={3} textAlignVertical="top"
              autoFocus
            />
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.modalCancelBtn} onPress={() => setDiscountModal(false)}>
                <Text style={styles.modalCancelTxt}>Back</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.modalSaveBtn, acting && { opacity: 0.6 }]} onPress={submitDiscountApproval} disabled={acting}>
                {acting ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.modalSaveTxt}>Approve</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Release / forfeit reservation modal */}
      <Modal visible={releaseModal} transparent animationType="fade" onRequestClose={() => setReleaseModal(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Release Reservation</Text>
            <Text style={styles.linkHintTxt}>Release returns the reservation to the buyer; forfeit records it as lost (e.g. the buyer backed out).</Text>
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.modalCancelBtn} onPress={() => setReleaseModal(false)}>
                <Text style={styles.modalCancelTxt}>Back</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.modalSaveBtn, { backgroundColor: '#DC2626' }]} onPress={() => submitRelease('forfeited')}>
                <Text style={styles.modalSaveTxt}>Forfeit</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.modalSaveBtn} onPress={() => submitRelease('released')}>
                <Text style={styles.modalSaveTxt}>Release</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Reservation details edit modal */}
      <Modal visible={resModal} transparent animationType="slide" onRequestClose={() => setResModal(false)}>
        <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView style={styles.modalCard} keyboardShouldPersistTaps="handled">
            <Text style={styles.modalTitle}>Edit Reservation</Text>
            <Text style={styles.label}>Reservation amount (KES)</Text>
            <TextInput style={styles.modalInputSingle} value={resAmount} onChangeText={setResAmount}
              placeholder="0.00" placeholderTextColor="#94A3B8" keyboardType="decimal-pad" />
            <View style={{ marginBottom: 12 }}>
              <DateField label="EXPIRES" value={resExpiry} onChange={setResExpiry} />
            </View>
            <TouchableOpacity style={styles.rowBetween} onPress={() => setResPaid(p => !p)}>
              <Text style={styles.label}>Reservation payment received</Text>
              <Ionicons name={resPaid ? 'checkbox' : 'square-outline'} size={20} color={SC} />
            </TouchableOpacity>
            <Text style={[styles.label, { marginTop: 10 }]}>Special conditions</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="Optional"
              placeholderTextColor="#94A3B8"
              value={resConditions}
              onChangeText={setResConditions}
              multiline numberOfLines={3} textAlignVertical="top"
            />
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.modalCancelBtn} onPress={() => setResModal(false)}>
                <Text style={styles.modalCancelTxt}>Back</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.modalSaveBtn, acting && { opacity: 0.6 }]} onPress={submitResDetails} disabled={acting}>
                {acting ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.modalSaveTxt}>Save</Text>}
              </TouchableOpacity>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

function InfoRow({ icon, label, value, link }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; value: string; link?: boolean }) {
  return (
    <View style={styles.infoRow}>
      <Ionicons name={icon} size={14} color="#94A3B8" style={{ marginTop: 1 }} />
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={[styles.infoValue, link && { color: '#1D4ED8' }]} numberOfLines={3}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe:   { flex: 1, backgroundColor: SBG },
  scroll: { padding: 16, gap: 14, paddingBottom: 24 },

  hero: {
    backgroundColor: SC, borderRadius: 18, padding: 20, gap: 8,
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2, shadowRadius: 8, elevation: 6,
  },
  heroTop:     { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  heroNum:     { fontSize: 10, fontWeight: '800', color: 'rgba(255,255,255,0.5)', letterSpacing: 0.8, marginBottom: 2 },
  heroListing: { fontSize: 18, fontWeight: '900', color: '#fff' },
  heroLoc:     { fontSize: 12, color: 'rgba(255,255,255,0.65)', marginTop: 2 },
  heroLbl:     { fontSize: 10, fontWeight: '700', color: 'rgba(255,255,255,0.55)', marginTop: 6, letterSpacing: 0.6 },
  heroPrice:   { fontSize: 26, fontWeight: '900', color: '#fff' },
  heroCounter: { fontSize: 13, fontWeight: '700', color: '#FDE68A', marginTop: 2 },
  badge:       { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, alignSelf: 'flex-start' },
  badgeTxt:    { fontSize: 11, fontWeight: '800' },

  card: { backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', padding: 16, gap: 10 },
  sectionLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1.2, color: '#94A3B8' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  linkHintTxt: { fontSize: 12, color: '#94A3B8', lineHeight: 17 },
  editLinkTxt: { fontSize: 12, fontWeight: '800', color: SC },

  infoRow:   { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  infoLabel: { fontSize: 12, color: '#94A3B8', width: 96 },
  infoValue: { flex: 1, fontSize: 13, fontWeight: '600', color: '#0F172A' },

  secondaryBtn: { backgroundColor: '#F1F5F9', borderRadius: 10, paddingVertical: 10, alignItems: 'center', marginTop: 4 },
  secondaryBtnTxt: { fontSize: 13, fontWeight: '700', color: '#475569' },

  deleteLinkBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 10 },
  deleteLinkTxt: { fontSize: 13, fontWeight: '700', color: '#DC2626' },

  actionsWrap: { borderTopWidth: 1, borderTopColor: '#E2E8F0', backgroundColor: '#fff', padding: 16, flexDirection: 'row', alignItems: 'center' },
  actionBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 16 },
  actionTxt: { fontSize: 13, fontWeight: '800', color: '#fff' },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  modalCard:    { backgroundColor: '#fff', borderRadius: 16, padding: 20, gap: 12, width: '100%', maxHeight: '85%' },
  modalTitle:   { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  label: { fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 2 },
  modalInput: {
    backgroundColor: '#F8FAFC', borderRadius: 10, borderWidth: 1.5, borderColor: '#E2E8F0',
    paddingHorizontal: 12, paddingVertical: 11, fontSize: 14, color: '#0F172A', minHeight: 80,
  },
  modalInputSingle: {
    backgroundColor: '#F8FAFC', borderRadius: 10, borderWidth: 1.5, borderColor: '#E2E8F0',
    paddingHorizontal: 12, paddingVertical: 11, fontSize: 14, color: '#0F172A', marginBottom: 10,
  },
  modalActions:   { flexDirection: 'row', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' },
  modalCancelBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10 },
  modalCancelTxt: { fontSize: 13, fontWeight: '700', color: '#94A3B8' },
  modalSaveBtn:   { backgroundColor: SC, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 10 },
  modalSaveTxt:   { fontSize: 13, fontWeight: '700', color: '#fff' },

  submitBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: SC, borderRadius: 14, paddingVertical: 14 },
  submitTxt: { fontSize: 15, fontWeight: '800', color: '#fff' },
});

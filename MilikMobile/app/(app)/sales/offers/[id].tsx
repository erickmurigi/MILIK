import { ReactNode, useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, RefreshControl, Linking, KeyboardAvoidingView, Platform } from 'react-native';
import Modal from '../../../../components/milik/Modal';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { DateField } from '../../../../components/ui/DateField';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SummaryHeader, Section, KeyValue, ActionBar, Button, IconButton, ErrorState, ReasonSheet, TextField, theme,
  SheetFoot,
} from '../../../../components/milik';
import { useApprovals } from '../../../../hooks/useApprovals';
import { useSaleSettings } from '../../../../hooks/useSaleSettings';
import { fmtDate, fmtKES, todayISO } from '../../../../utils/pmsFormat';
import { refName, saleError, OFFER_STATUS_STYLE, OFFER_TRANSITIONS } from '../../../../utils/sales';
import { milikAlert } from '../../../../components/milik/dialog';

const STATUS_STYLE = OFFER_STATUS_STYLE;

const TRANSITION_LABEL: Record<string, { label: string; icon: React.ComponentProps<typeof Ionicons>['name'] }> = {
  negotiating: { label: 'Counter offer', icon: 'swap-horizontal-outline' },
  accepted:    { label: 'Accept',        icon: 'checkmark-outline' },
  rejected:    { label: 'Reject',        icon: 'close-outline' },
  expired:     { label: 'Mark expired',  icon: 'time-outline' },
  withdrawn:   { label: 'Withdraw',      icon: 'arrow-undo-outline' },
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
  createdBy?:             string | { _id?: string } | null;
  expiredAutomaticallyAt?: string | null;
  cancellationRequest?: {
    requestedBy?: string | { _id?: string } | null;
    requestedAt?: string | null;
    reason?: string;
    feeOutcome?: '' | 'released' | 'forfeited';
    decision?: '' | 'pending' | 'approved' | 'rejected';
    decidedAt?: string | null;
    decisionNote?: string;
  };
};

export default function OfferDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { terms: T } = useSaleSettings();
  const { can, selfBlock } = useApprovals();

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

  // Reservation release modal
  const [releaseModal, setReleaseModal] = useState(false);

  // Reservation details edit
  const [resModal, setResModal] = useState(false);
  const [resAmount, setResAmount] = useState('');
  const [resExpiry, setResExpiry] = useState(todayISO());
  const [resPaid, setResPaid] = useState(false);
  const [resConditions, setResConditions] = useState('');

  // Reservation cancellation: staff request it, a manager approves or rejects
  const [cancelModal, setCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelFee, setCancelFee] = useState<'' | 'released' | 'forfeited'>('');
  const [rejectModal, setRejectModal] = useState(false);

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
      milikAlert('Not updated', saleError(err, 'Failed to update this offer.'));
    } finally {
      setActing(false);
    }
  };

  const confirmSimple = (status: string) => {
    const t = TRANSITION_LABEL[status];
    milikAlert(`${t?.label ?? status}?`, `Move this offer to "${STATUS_STYLE[status]?.label ?? status}"?`, [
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
    if (!Number.isFinite(amt) || amt < 0) { milikAlert('Amount needed', 'Enter a valid counter-offer amount.'); return; }
    setCounterModal(false);
    await applyStatus('negotiating', { counterOfferAmount: amt, negotiationNotes: counterNotes.trim() || undefined });
  };

  const openDiscountModal = () => setDiscountModal(true);

  const submitDiscountApproval = async (discountReason: string) => {
    if (!discountReason.trim()) { milikAlert('Reason needed', 'Give a reason for approving this discount.'); return; }
    setActing(true);
    try {
      await api.patch(`/sale/offers/${id}/approve-discount`, { reason: discountReason.trim() });
      setDiscountModal(false);
      await load('silent');
    } catch (err) {
      milikAlert('Not approved', saleError(err, 'Failed to approve the discount.'));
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
      milikAlert('Not updated', saleError(err, 'Failed to update the reservation.'));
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
      milikAlert('Not updated', saleError(err, 'Failed to update the reservation details.'));
    } finally {
      setActing(false);
    }
  };

  const openCancel = () => { setCancelReason(''); setCancelFee(''); setCancelModal(true); };

  const submitCancelRequest = async () => {
    const feeHeldNow = (offer?.reservationAmount ?? 0) > 0 && offer?.reservationReleaseStatus === 'held';
    if (!cancelReason.trim()) { milikAlert('Reason needed', 'Give a reason for cancelling the reservation.'); return; }
    if (feeHeldNow && !cancelFee) { milikAlert('Fee decision needed', 'Say whether the reservation fee is refunded or kept.'); return; }
    setActing(true);
    try {
      await api.post(`/sale/offers/${id}/cancellation-request`, { reason: cancelReason.trim(), feeOutcome: cancelFee || undefined });
      setCancelModal(false);
      await load('silent');
    } catch (err) {
      milikAlert('Not sent', saleError(err, 'Failed to request the cancellation.'));
    } finally {
      setActing(false);
    }
  };

  const decideCancel = async (decision: 'approved' | 'rejected', note = '') => {
    setActing(true);
    try {
      await api.post(`/sale/offers/${id}/cancellation-decision`, { decision, note: note.trim() });
      setRejectModal(false);
      await load('silent');
    } catch (err) {
      milikAlert('Not updated', saleError(err, 'Failed to decide this cancellation.'));
    } finally {
      setActing(false);
    }
  };

  const confirmApproveCancel = () => milikAlert(
    'Cancel reservation?',
    `The unit becomes available again${offer?.cancellationRequest?.feeOutcome ? ` and the fee is ${offer.cancellationRequest.feeOutcome === 'released' ? 'refunded' : 'kept'}` : ''}.`,
    [{ text: 'Back', style: 'cancel' }, { text: 'Approve', style: 'destructive', onPress: () => decideCancel('approved') }],
  );

  const convertToDeal = () => {
    milikAlert(`Create ${T.saleDeal}?`, `Create a ${T.saleDeal.toLowerCase()} from this accepted offer.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Create',
        onPress: async () => {
          setActing(true);
          try {
            const { data } = await api.post(`/sale/deals/from-offer/${id}`, {});
            router.replace(`/sales/deals/${data._id}` as any);
          } catch (err) {
            milikAlert('Not created', saleError(err, `Failed to create the ${T.saleDeal.toLowerCase()}.`));
          } finally {
            setActing(false);
          }
        },
      },
    ]);
  };

  const deleteOffer = () => {
    milikAlert('Delete offer?', 'This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => {
          setActing(true);
          try {
            await api.delete(`/sale/offers/${id}`);
            router.back();
          } catch (err) {
            milikAlert('Not deleted', saleError(err, 'Failed to delete this offer.'));
            setActing(false);
          }
        },
      },
    ]);
  };

  if (loading && !offer) return <MilikLoader fullscreen />;
  if (!offer) {
    return <Screen><ErrorState message={error || 'Could not load this offer.'} onRetry={() => load('initial')} /></Screen>;
  }

  const sc = STATUS_STYLE[offer.status] ?? STATUS_STYLE.pending;
  const allowed = OFFER_TRANSITIONS[offer.status] ?? [];
  const isAccepted = offer.status === 'accepted';
  const canApproveDiscount = ['pending', 'negotiating'].includes(offer.status);
  const canDelete = offer.status !== 'accepted';
  const feeHeld = (offer.reservationAmount ?? 0) > 0 && offer.reservationReleaseStatus === 'held';
  const canReleaseReservation = (isAccepted || offer.status === 'expired') && feeHeld;
  const cancelReq = offer.cancellationRequest;
  const cancelPending = cancelReq?.decision === 'pending';
  const phone = offer.buyer?.phone;

  // Rights as the server checks them.
  const canUpdate = can('sale-offers', 'update', 'propertySale');
  const hasApproveRight = can('sale-offers', 'approve', 'propertySale');
  const canCreateDeal = can('sale-deals', 'create', 'propertySale');
  const discountBlock = !hasApproveRight ? "You don't have the right to approve discounts." : selfBlock(offer.createdBy, 'offer');
  const cancelDecisionBlock = !hasApproveRight ? "Waiting for a manager's approval." : selfBlock(cancelReq?.requestedBy, 'reservation cancellation');

  // Status actions: the main three stay visible; expiring / withdrawing sit behind "More".
  // Cancelling an accepted offer (its reservation) is a request a manager approves, never a direct withdraw.
  const statusActions = canUpdate ? allowed.filter(st => TRANSITION_LABEL[st] && !(isAccepted && st === 'withdrawn')) : [];
  const primary = statusActions.filter(st => st === 'accepted' || st === 'negotiating' || st === 'rejected');
  const secondary = statusActions.filter(st => !(primary as string[]).includes(st));
  const showSecondaryInline = primary.length === 0;
  const canRequestCancel = isAccepted && canUpdate && !cancelPending;
  const openMore = () => milikAlert('More actions', undefined, [
    ...secondary.map(st => ({ text: TRANSITION_LABEL[st].label, onPress: () => confirmSimple(st) })),
    ...(canRequestCancel ? [{ text: 'Cancel reservation', style: 'destructive' as const, onPress: openCancel }] : []),
    { text: 'Back', style: 'cancel' as const },
  ]);

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
      >
        {error ? <View style={{ marginHorizontal: -space.lg }}><ErrorBanner message={error} onRetry={() => load('refresh')} /></View> : null}

        <SummaryHeader
          overline={offer.offerNumber}
          title={refName(offer.listing, 'title', 'listingNumber') || '—'}
          subtitle={offer.listing?.location || undefined}
          status={sc.label}
          statusTone={sc.tone}
          amount={fmtKES(offer.offerAmount)}
          amountCaption={offer.counterOfferAmount != null ? `Counter ${fmtKES(offer.counterOfferAmount)}` : 'offered'}
          meta={[
            { icon: 'person-outline', text: refName(offer.buyer, 'fullName') || null },
            { icon: 'calendar-outline', text: offer.offerDate ? fmtDate(offer.offerDate) : null },
          ]}
        />

        <Section title="Details">
          <KeyValue label={T.saleBuyer} value={refName(offer.buyer, 'fullName') || '—'} />
          {phone ? <KeyValue label="Phone" value={phone} onPress={() => Linking.openURL(`tel:${phone.replace(/[^\d+]/g, '')}`).catch(() => {})} /> : null}
          <KeyValue label={T.saleAgent} value={refName(offer.agent, 'fullName') || '—'} />
          <KeyValue label={`${T.saleOffer} date`} value={offer.offerDate ? fmtDate(offer.offerDate) : ''} />
          <KeyValue label="Valid until" value={offer.validityDate ? fmtDate(offer.validityDate) : ''} last={!offer.negotiationNotes && !offer.specialConditions} />
          {offer.negotiationNotes ? <Text style={styles.note}><Text style={styles.noteLabel}>Notes  </Text>{offer.negotiationNotes}</Text> : null}
          {offer.specialConditions ? <Text style={styles.note}><Text style={styles.noteLabel}>Conditions  </Text>{offer.specialConditions}</Text> : null}
        </Section>

        {offer.discountApprovedAt ? (
          <Section title="Discount approval">
            <KeyValue label="Approved" value={fmtDate(offer.discountApprovedAt)} tone="success" />
            <KeyValue label="Reason" value={offer.discountApprovedReason} last />
          </Section>
        ) : canApproveDiscount ? (
          <Section title="Discount approval">
            <View style={styles.body}>
              <Text style={styles.hint}>If this {T.saleOffer.toLowerCase()} is below the approved selling price, approve the discount before accepting.</Text>
              <Button title="Approve discount" icon="checkmark" variant="approve" compact disabled={!!discountBlock} onPress={openDiscountModal} style={{ alignSelf: 'flex-start' }} />
              {discountBlock ? <Text style={styles.blocked}>{discountBlock}</Text> : null}
            </View>
          </Section>
        ) : null}

        {cancelReq?.decision ? (
          <Section title="Reservation cancellation">
            <KeyValue
              label="Status"
              value={cancelPending ? 'Waiting for approval' : cancelReq.decision === 'approved' ? 'Approved' : 'Rejected'}
              tone={cancelPending ? 'warning' : cancelReq.decision === 'approved' ? 'danger' : 'success'}
            />
            <KeyValue label="Requested" value={cancelReq.requestedAt ? fmtDate(cancelReq.requestedAt) : ''} />
            {cancelReq.feeOutcome ? <KeyValue label="Fee" value={cancelReq.feeOutcome === 'released' ? 'Refund to the buyer' : 'Keep (forfeit)'} /> : null}
            {cancelReq.decisionNote ? <KeyValue label="Manager's note" value={cancelReq.decisionNote} /> : null}
            <Text style={styles.note}><Text style={styles.noteLabel}>Reason  </Text>{cancelReq.reason || '—'}</Text>
            {cancelPending ? (
              <View style={styles.body}>
                <View style={styles.sheetActions}>
                  <Button title="Reject" variant="outline" flex compact disabled={acting || !!cancelDecisionBlock} onPress={() => setRejectModal(true)} />
                  <Button title="Approve" variant="danger" flex compact disabled={acting || !!cancelDecisionBlock} onPress={confirmApproveCancel} />
                </View>
                {cancelDecisionBlock ? <Text style={styles.blocked}>{cancelDecisionBlock}</Text> : null}
              </View>
            ) : null}
          </Section>
        ) : null}

        {isAccepted || canReleaseReservation ? (
          <Section
            title="Reservation"
            right={canUpdate && isAccepted ? <Pressable hitSlop={10} onPress={openResModal} accessibilityRole="button"><Text style={styles.headLink}>Edit</Text></Pressable> : undefined}
          >
            <KeyValue label="Amount" value={fmtKES(offer.reservationAmount || 0)} />
            <KeyValue label="Started" value={offer.reservationDate ? fmtDate(offer.reservationDate) : ''} />
            <KeyValue
              label={offer.status === 'expired' ? 'Expired' : 'Expires'}
              value={offer.reservationExpiryDate ? `${fmtDate(offer.reservationExpiryDate)}${offer.expiredAutomaticallyAt ? ' (automatically)' : ''}` : ''}
            />
            <KeyValue label="Payment" value={offer.reservationPaymentStatus === 'paid' ? 'Paid' : 'Pending'} tone={offer.reservationPaymentStatus === 'paid' ? 'success' : 'warning'} />
            <KeyValue
              label="Release"
              value={offer.reservationReleaseStatus === 'held' ? 'Held' : offer.reservationReleaseStatus === 'released' ? 'Released' : 'Forfeited'}
              last={!(canReleaseReservation && canUpdate)}
            />
            {canReleaseReservation && canUpdate ? (
              <View style={styles.bodyTop}>
                <Button title="Release or forfeit" variant="outline" compact onPress={() => setReleaseModal(true)} />
              </View>
            ) : null}
          </Section>
        ) : null}

        {canDelete && canUpdate ? (
          <Button title={`Delete ${T.saleOffer.toLowerCase()}`} icon="trash-outline" variant="danger" disabled={acting} onPress={deleteOffer} />
        ) : null}
      </ScrollView>

      {isAccepted || statusActions.length > 0 ? (
        <ActionBar note={isAccepted && !canCreateDeal ? `You don't have the right to create ${T.saleDeals.toLowerCase()}.` : undefined}>
          {primary.includes('rejected') ? <Button title="Reject" icon="close" variant="danger" flex disabled={acting} onPress={() => confirmSimple('rejected')} /> : null}
          {primary.includes('negotiating') ? <Button title="Counter" icon="swap-horizontal-outline" variant="outline" flex disabled={acting} onPress={openCounter} /> : null}
          {primary.includes('accepted') ? <Button title="Accept" icon="checkmark" variant="approve" flex loading={acting} onPress={() => confirmSimple('accepted')} /> : null}
          {showSecondaryInline ? secondary.map(st => (
            <Button key={st} title={TRANSITION_LABEL[st].label} icon={TRANSITION_LABEL[st].icon} variant="outline" flex disabled={acting} onPress={() => confirmSimple(st)} />
          )) : secondary.length || canRequestCancel ? (
            <IconButton icon="ellipsis-horizontal" label="More actions" onPress={openMore} />
          ) : null}
          {isAccepted && canCreateDeal ? (
            <Button title={`Create ${T.saleDeal.toLowerCase()}`} icon="briefcase-outline" flex loading={acting} onPress={convertToDeal} />
          ) : null}
        </ActionBar>
      ) : null}

      {/* Counter-offer */}
      <Sheet visible={counterModal} title="Counter offer" onClose={() => setCounterModal(false)}
        actions={<><Button title="Back" variant="outline" flex onPress={() => setCounterModal(false)} /><Button title="Send counter" flex onPress={submitCounter} /></>}>
        <TextField label="Counter amount" required prefix="KES" value={counterAmount} onChangeText={setCounterAmount} placeholder="0.00" keyboardType="decimal-pad" autoFocus />
        <TextField label="Notes" value={counterNotes} onChangeText={setCounterNotes} placeholder="Negotiation notes (optional)" multiline />
      </Sheet>

      {/* Approve discount */}
      <ReasonSheet
        visible={discountModal}
        title="Approve discount"
        required
        confirmLabel="Approve"
        confirmVariant="primary"
        onCancel={() => { if (!acting) setDiscountModal(false); }}
        onConfirm={submitDiscountApproval}
      />

      {/* Release / forfeit reservation */}
      <Sheet visible={releaseModal} title="Release reservation" onClose={() => setReleaseModal(false)}
        message="Release returns the reservation to the buyer; forfeit records it as lost (for example, the buyer backed out)."
        actions={<><Button title="Back" variant="outline" flex onPress={() => setReleaseModal(false)} /><Button title="Forfeit" variant="danger" flex onPress={() => submitRelease('forfeited')} /><Button title="Release" flex onPress={() => submitRelease('released')} /></>}>
        {null}
      </Sheet>

      {/* Request reservation cancellation */}
      <Sheet visible={cancelModal} busy={acting} title="Cancel reservation" onClose={() => setCancelModal(false)}
        message="A manager must approve before the unit is released."
        actions={<><Button title="Back" variant="outline" flex disabled={acting} onPress={() => setCancelModal(false)} /><Button title="Send request" variant="danger" flex loading={acting} onPress={submitCancelRequest} /></>}>
        <TextField label="Reason" required value={cancelReason} onChangeText={setCancelReason} placeholder="Why is the reservation being cancelled?" multiline autoFocus />
        {feeHeld ? (
          <View style={{ gap: space.xs }}>
            <Text style={styles.noteLabel}>Reservation fee of {fmtKES(offer.reservationAmount || 0)}</Text>
            {(['released', 'forfeited'] as const).map(v => (
              <Pressable key={v} style={styles.check} onPress={() => setCancelFee(v)} accessibilityRole="radio" accessibilityState={{ checked: cancelFee === v }}>
                <Ionicons name={cancelFee === v ? 'radio-button-on' : 'radio-button-off'} size={20} color={cancelFee === v ? theme.color.primary : theme.color.textFaint} />
                <Text style={styles.checkTxt}>{v === 'released' ? 'Refund to the buyer' : 'Keep (forfeit)'}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </Sheet>

      {/* Reject a cancellation request */}
      <ReasonSheet
        visible={rejectModal}
        title="Reject cancellation"
        confirmLabel="Reject"
        confirmVariant="primary"
        onCancel={() => { if (!acting) setRejectModal(false); }}
        onConfirm={(note: string) => decideCancel('rejected', note)}
      />

      {/* Reservation details */}
      <Sheet visible={resModal} busy={acting} title="Edit reservation" onClose={() => setResModal(false)}
        actions={<><Button title="Back" variant="outline" flex disabled={acting} onPress={() => setResModal(false)} /><Button title="Save" flex loading={acting} onPress={submitResDetails} /></>}>
        <TextField label="Reservation amount" prefix="KES" value={resAmount} onChangeText={setResAmount} placeholder="0.00" keyboardType="decimal-pad" />
        <DateField label="Expires" value={resExpiry} onChange={setResExpiry} />
        <Pressable style={styles.check} onPress={() => setResPaid(p => !p)} accessibilityRole="checkbox" accessibilityState={{ checked: resPaid }}>
          <Ionicons name={resPaid ? 'checkbox' : 'square-outline'} size={20} color={resPaid ? theme.color.primary : theme.color.textFaint} />
          <Text style={styles.checkTxt}>Reservation payment received</Text>
        </Pressable>
        <TextField label="Special conditions" value={resConditions} onChangeText={setResConditions} placeholder="Optional" multiline />
      </Sheet>
    </Screen>
  );
}

/** Bottom sheet with a title, optional message, scrolling body and a button row. */
function Sheet({ visible, busy, title, message, onClose, actions, children }: {
  visible: boolean; busy?: boolean; title: string; message?: string;
  onClose: () => void; actions: ReactNode; children: ReactNode;
}) {
  const close = () => { if (!busy) onClose(); };
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={close} statusBarTranslucent>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={styles.backdrop} onPress={close} accessibilityLabel="Close" />
        <View style={styles.sheet}>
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
  scroll:    { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:      { paddingVertical: space.md, gap: space.sm },
  bodyTop:   { paddingVertical: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider, alignItems: 'flex-start' },
  hint:      { fontSize: 12.5, color: color.textMuted, lineHeight: 18 },
  blocked:   { fontSize: 11.5, color: color.textMuted },
  note:      { fontSize: 13.5, lineHeight: 20, color: color.textSecondary, paddingVertical: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  noteLabel: { fontSize: 13, color: color.textMuted },
  headLink:  { fontSize: 12, fontWeight: '700', color: color.primary },
  check:     { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 36 },
  checkTxt:  { flex: 1, fontSize: 13.5, color: color.text },

  backdrop:     { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)' },
  sheet:        { backgroundColor: color.surface, borderTopLeftRadius: radius.lg + 4, borderTopRightRadius: radius.lg + 4, maxHeight: '90%' },
  sheetBody:    { padding: space.lg, paddingBottom: space.xxl + 8, gap: space.md },
  grip:         { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: color.border, marginTop: space.sm },
  sheetMsg:     { fontSize: 13, lineHeight: 19, color: color.textMuted, marginTop: -space.xs },
  sheetActions: { flexDirection: 'row', gap: space.sm, marginTop: space.xs },
});

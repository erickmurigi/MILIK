import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl,
  ActivityIndicator, Alert, TextInput, Modal, Linking,
  KeyboardAvoidingView, Platform, useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { DateField } from '../../../../components/ui/DateField';
import { ErrorBanner, ErrorState } from '../../../../components/ui/PmsStates';
import { useSaleSettings } from '../../../../hooks/useSaleSettings';
import { cleanDecimal, fmtDate, fmtKES, fmtMoney, todayISO } from '../../../../utils/pmsFormat';
import { preferredCashbook, round2, type Cashbook } from '../../../../utils/carwash';
import { uploadDocument } from '../../../../utils/uploadDocument';
import { API_BASE_URL, STORAGE_KEYS } from '../../../../constants';
import {
  DEAL_STATUS_STYLE, LEGAL_STATUSES, LEGAL_STATUS_LABEL, PAYMENT_METHODS, PAYMENT_METHOD_LABEL, PAYMENT_TYPES,
  SBG, SC, dealBalance, dealPct, humanize, refName, saleError,
} from '../../../../utils/sales';

type ScheduleItem = {
  _id:               string;
  installmentNumber: number;
  dueDate:           string;
  expectedAmount:    number;
  description?:      string;
  status:            'upcoming' | 'overdue' | 'paid' | 'waived';
};

type PaymentAttachment = {
  _id:          string;
  label?:       string;
  originalName?: string;
  filename:     string;
  mimetype?:    string;
  uploadedAt?:  string;
};

type Payment = {
  _id:           string;
  paymentNumber?: string;
  paymentDate:   string;
  amount:        number;
  paymentType:   string;
  paymentMethod: string;
  reference?:    string;
  notes?:        string;
  status:        'paid' | 'pending' | 'cancelled';
  collectionMethod?: 'direct' | 'advocate_trust';
  attachments?:  PaymentAttachment[];
};

type DepositConfirmation = {
  _id:        string;
  date:       string;
  amount:     number;
  reference?: string;
  notes?:     string;
  voided?:    boolean;
  voidedAt?:  string;
  voidReason?: string;
};

type DealDocument = {
  _id:          string;
  label?:       string;
  originalName?: string;
  filename:     string;
  mimetype?:    string;
  uploadedAt?:  string;
};

type Deal = {
  _id:                  string;
  dealNumber?:          string;
  listing?:             { title?: string; listingNumber?: string; location?: string; town?: string };
  buyer?:               { fullName?: string; buyerNumber?: string; phone?: string; email?: string };
  agent?:               { fullName?: string; phone?: string };
  agreedPrice:          number;
  totalPaid?:           number;
  balance?:             number;
  status:               string;
  dealDate?:            string;
  expectedClosingDate?: string;
  actualClosingDate?:   string;
  notes?:               string;
  legalStatus?:         { status?: string; documentReference?: string; lawFirm?: string } | null;
  documents?:           DealDocument[];
  collectionMode?:      'full_price' | 'deposit_only';
  depositPct?:          number | null;
  depositAmount?:       number | null;
  depositCompletedAt?:  string | null;
  programmeReference?:  string;
  depositConfirmations?: DepositConfirmation[];
};

// Same asset-account test the web uses to decide which accounts are cashbooks.
const CASHBOOK_RE = /cash|bank|m-?pesa|mobile money|wallet|petty|till|collection/i;
const isCashbook = (a: Record<string, any>) =>
  !a?.isHeader && a?.isPosting !== false && !a?.isControl &&
  CASHBOOK_RE.test(`${a?.name || ''} ${a?.group || ''} ${a?.subGroup || ''}`);

// preferredCashbook (shared with Car Wash) knows cash / mpesa / bank
const CASHBOOK_METHOD: Record<string, string> = { cash: 'cash', mpesa: 'mpesa', bank_transfer: 'bank', cheque: 'bank', other: 'other' };

const REF_LABEL: Record<string, { label: string; hint: string }> = {
  mpesa:         { label: 'M-Pesa transaction code', hint: 'e.g. QJ1X23ABC4D' },
  cheque:        { label: 'Cheque number',           hint: 'Cheque no.' },
  bank_transfer: { label: 'EFT / reference no.',     hint: 'e.g. RTGS/001/2026' },
};

const SCHEDULE_STYLE: Record<string, { bg: string; color: string; label: string }> = {
  paid:     { bg: '#D1FAE5', color: '#065F46', label: 'Paid'     },
  waived:   { bg: '#E0E7FF', color: '#4338CA', label: 'Waived'   },
  overdue:  { bg: '#FEE2E2', color: '#DC2626', label: 'Overdue'  },
  upcoming: { bg: '#F1F5F9', color: '#64748B', label: 'Upcoming' },
};

export default function DealDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { height } = useWindowDimensions();
  const { terms: T, paymentConfirmation } = useSaleSettings();

  const [deal,       setDeal]       = useState<Deal | null>(null);
  const [schedule,   setSchedule]   = useState<ScheduleItem[]>([]);
  const [payments,   setPayments]   = useState<Payment[]>([]);
  const [scheduleErr, setScheduleErr] = useState<string | null>(null);
  const [paymentsErr, setPaymentsErr] = useState<string | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const [tab,        setTab]        = useState<'schedule' | 'payments'>('schedule');
  const [closing,    setClosing]    = useState(false);
  const reqRef = useRef(0);

  // Payment form
  const [payModal,  setPayModal]  = useState(false);
  const [saving,    setSaving]    = useState(false);
  const savingRef = useRef(false);
  const [payAmount, setPayAmount] = useState('');
  const [payType,   setPayType]   = useState<string>('installment');
  const [payMethod, setPayMethod] = useState<string>('bank_transfer');
  const [payDate,   setPayDate]   = useState(todayISO());
  const [payRef,    setPayRef]    = useState('');
  const [payNotes,  setPayNotes]  = useState('');
  const [cashbooks, setCashbooks] = useState<Cashbook[]>([]);
  const [cashbookId, setCashbookId] = useState('');
  const [cashbooksLoading, setCashbooksLoading] = useState(false);
  const [cashbooksErr, setCashbooksErr] = useState<string | null>(null);

  // Cancel deal
  const [cancelModal, setCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [depositAction, setDepositAction] = useState<'void' | 'forfeit'>('void');
  const [cancelling, setCancelling] = useState(false);

  // Legal status
  const [legalPickerOpen, setLegalPickerOpen] = useState(false);
  const [legalSaving, setLegalSaving] = useState(false);

  // Documents
  const [docUploading, setDocUploading] = useState(false);
  const [docOpeningId, setDocOpeningId] = useState<string | null>(null);

  // Deposit-only
  const [depositAmountInput, setDepositAmountInput] = useState('');
  const [depositDate, setDepositDate] = useState(todayISO());
  const [depositRef, setDepositRef] = useState('');
  const [depositNotes, setDepositNotes] = useState('');
  const [depositConfirming, setDepositConfirming] = useState(false);
  const [voidConfirmModal, setVoidConfirmModal] = useState<{ confirmationId: string } | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voiding, setVoiding] = useState(false);

  // Payments: void / confirm / evidence
  const [voidPaymentModal, setVoidPaymentModal] = useState<Payment | null>(null);
  const [voidRefundRef, setVoidRefundRef] = useState('');
  const [voidRefundConfirmed, setVoidRefundConfirmed] = useState(false);
  const [voidingPayment, setVoidingPayment] = useState(false);
  const [confirmingPaymentId, setConfirmingPaymentId] = useState<string | null>(null);
  const [evidenceUploadingId, setEvidenceUploadingId] = useState<string | null>(null);
  const [evidenceOpeningId, setEvidenceOpeningId] = useState<string | null>(null);

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent') => {
    const rid = ++reqRef.current;
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    // The deal is the page; the schedule / payments are separate endpoints with their own permissions.
    const [d, s, p] = await Promise.allSettled([
      api.get(`/sale/deals/${id}`),
      api.get('/sale/schedule', { params: { dealId: id } }),
      api.get('/sale/payments', { params: { deal: id, limit: 200 } }),
    ]);
    if (rid !== reqRef.current) return;

    if (d.status === 'fulfilled') { setDeal(d.value.data); setError(null); }
    else setError(saleError(d.reason, 'Could not load this deal.'));

    if (s.status === 'fulfilled') { setSchedule(Array.isArray(s.value.data?.data) ? s.value.data.data : []); setScheduleErr(null); }
    else setScheduleErr(saleError(s.reason, 'Could not load the instalment schedule.'));

    if (p.status === 'fulfilled') { setPayments(Array.isArray(p.value.data?.data) ? p.value.data.data : []); setPaymentsErr(null); }
    else setPaymentsErr(saleError(p.reason, 'Could not load the payments.'));

    setLoading(false);
    setRefreshing(false);
  }, [id]);

  useEffect(() => { load('initial'); }, [load]);

  const loadCashbooks = useCallback(async () => {
    setCashbooksLoading(true);
    setCashbooksErr(null);
    try {
      const { data } = await api.get('/chart-of-accounts', { params: { type: 'asset' } });
      const rows: Record<string, any>[] = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];
      setCashbooks(rows.filter(isCashbook).map(a => ({
        _id: String(a._id), code: a.code, name: String(a.name ?? a.accountName ?? ''), subGroup: a.subGroup,
      })));
    } catch (e) {
      setCashbooksErr(saleError(e, 'Could not load the cashbook accounts.'));
    } finally { setCashbooksLoading(false); }
  }, []);

  // Keep a valid cashbook selected: the method's own default, or whatever the cashier picked if still in the list
  useEffect(() => {
    if (!cashbooks.length) { setCashbookId(''); return; }
    setCashbookId(cur => (cur && cashbooks.some(c => c._id === cur) ? cur : preferredCashbook(cashbooks, CASHBOOK_METHOD[payMethod] || 'other', {})));
  }, [cashbooks, payMethod]);

  const balance = useMemo(() => dealBalance(deal), [deal]);

  // Follow the method's own cashbook (M-Pesa -> the M-Pesa account ...); "other" keeps whatever was picked
  const changeMethod = (m: string) => {
    setPayMethod(m);
    if (m !== 'other' && cashbooks.length) setCashbookId(cur => preferredCashbook(cashbooks, CASHBOOK_METHOD[m] || 'other', {}) || cur);
  };

  const openPayment = () => {
    setPayAmount(''); setPayRef(''); setPayNotes('');
    setPayType(payments.some(p => p.status === 'paid') ? 'installment' : 'deposit');
    setPayMethod('bank_transfer'); setPayDate(todayISO());
    setPayModal(true);
    if (!cashbooks.length) loadCashbooks();
  };

  const recordPayment = () => {
    if (savingRef.current || !deal) return;
    const amt = round2(parseFloat(payAmount));
    if (!Number.isFinite(amt) || amt <= 0) { Alert.alert('Amount needed', 'Enter the amount received.'); return; }
    if (amt > balance + 0.01) {
      Alert.alert('Too much', `The balance on this ${T.saleDeal.toLowerCase()} is ${fmtKES(balance)}. A payment cannot be more than that.`);
      return;
    }
    if (cashbooks.length > 0 && !cashbookId) { Alert.alert('Cashbook needed', 'Choose the cashbook this payment goes into.'); return; }
    const cb = cashbooks.find(c => c._id === cashbookId);

    Alert.alert(
      'Record payment?',
      `${fmtKES(amt)} ${humanize(payType).toLowerCase()} by ${PAYMENT_METHOD_LABEL[payMethod] || payMethod}` +
      `${cb ? ` into ${cb.name}` : ''}, dated ${fmtDate(payDate)}.\n\nThis posts to the accounts.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Record',
          onPress: async () => {
            if (savingRef.current) return;
            savingRef.current = true; setSaving(true);
            try {
              await api.post('/sale/payments', {
                deal:          id,
                amount:        amt,
                paymentType:   payType,
                paymentMethod: payMethod,
                paymentDate:   payDate,
                cashbook:      cashbookId || undefined,
                reference:     payRef.trim() || undefined,
                notes:         payNotes.trim() || undefined,
              });
              setPayModal(false);
              setTab('payments');
              await load('silent');
            } catch (err) {
              Alert.alert('Payment not recorded', saleError(err, 'Failed to record the payment.'));
            } finally { savingRef.current = false; setSaving(false); }
          },
        },
      ],
    );
  };

  const closeDeal = () => {
    if (!deal || closing) return;
    Alert.alert(
      `Close ${T.saleDeal.toLowerCase()}?`,
      `${deal.dealNumber || 'This'} is fully paid. Closing marks the ${T.saleListing.toLowerCase()} as sold, approves the ${T.saleAgent.toLowerCase()}'s commission and posts to the accounts. This cannot be undone here.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Close',
          onPress: async () => {
            setClosing(true);
            try {
              await api.patch(`/sale/deals/${id}/close`, {});
              await load('silent');
            } catch (err) {
              Alert.alert('Could not close', saleError(err, `Failed to close the ${T.saleDeal.toLowerCase()}.`));
            } finally { setClosing(false); }
          },
        },
      ],
    );
  };

  const openCancelModal = () => {
    setCancelReason(''); setDepositAction('void'); setCancelModal(true);
  };

  const submitCancel = async () => {
    if (!deal || cancelling) return;
    setCancelling(true);
    try {
      await api.patch(`/sale/deals/${id}/cancel`, {
        cancellationReason: cancelReason.trim() || undefined,
        depositAction,
      });
      setCancelModal(false);
      await load('silent');
    } catch (err) {
      Alert.alert(`Could not cancel`, saleError(err, `Failed to cancel the ${T.saleDeal.toLowerCase()}.`));
    } finally { setCancelling(false); }
  };

  const setLegalStatus = async (status: string) => {
    if (!deal || legalSaving) return;
    setLegalPickerOpen(false);
    setLegalSaving(true);
    try {
      await api.patch(`/sale/deals/${id}/legal-status`, { status });
      await load('silent');
    } catch (err) {
      Alert.alert('Not updated', saleError(err, 'Failed to update the legal status.'));
    } finally { setLegalSaving(false); }
  };

  const attachDocument = () => {
    if (docUploading) return;
    Alert.alert('Attach Document', 'Documents are attached as photos (e.g. a scan of a signed page).', [
      { text: 'Take Photo', onPress: () => pickDocument('camera') },
      { text: 'Choose from Library', onPress: () => pickDocument('library') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const pickDocument = async (source: 'camera' | 'library') => {
    const perm = source === 'camera'
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permission needed', `Allow access to your ${source === 'camera' ? 'camera' : 'photos'} to attach a document.`);
      return;
    }
    const result = source === 'camera'
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.7 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
    if (result.canceled || !result.assets?.length) return;
    setDocUploading(true);
    try {
      await uploadDocument(`/sale/deals/${id}/documents`, result.assets[0].uri, { fieldName: 'document' });
      await load('silent');
    } catch (err) {
      Alert.alert('Not uploaded', saleError(err, 'Failed to attach the document.'));
    } finally { setDocUploading(false); }
  };

  const viewDocument = async (doc: DealDocument) => {
    if (docOpeningId) return;
    setDocOpeningId(doc._id);
    try {
      const token = await AsyncStorage.getItem(STORAGE_KEYS.AUTH_TOKEN);
      const destination = new File(Paths.cache, doc.filename);
      const file = await File.downloadFileAsync(
        `${API_BASE_URL}/uploads/sale-documents/${doc.filename}`,
        destination,
        { idempotent: true, headers: token ? { Authorization: `Bearer ${token}` } : undefined },
      );
      const available = await Sharing.isAvailableAsync();
      if (!available) throw new Error('Sharing is not available on this device.');
      await Sharing.shareAsync(file.uri, { dialogTitle: doc.label || doc.originalName || doc.filename });
    } catch (err) {
      Alert.alert('Could not open', saleError(err, 'Failed to open this document.'));
    } finally { setDocOpeningId(null); }
  };

  const deleteDocument = (doc: DealDocument) => {
    Alert.alert('Remove document?', doc.label || doc.originalName || 'This document', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove', style: 'destructive',
        onPress: async () => {
          try {
            await api.delete(`/sale/deals/${id}/documents/${doc._id}`);
            await load('silent');
          } catch (err) {
            Alert.alert('Not removed', saleError(err, 'Failed to remove this document.'));
          }
        },
      },
    ]);
  };

  const submitDepositConfirmation = async () => {
    if (!deal || depositConfirming) return;
    const amt = round2(parseFloat(depositAmountInput));
    if (!Number.isFinite(amt) || amt <= 0) { Alert.alert('Amount needed', 'Enter the deposit amount confirmed.'); return; }
    setDepositConfirming(true);
    try {
      await api.post(`/sale/deals/${id}/deposit-confirmations`, {
        amount: amt,
        date: depositDate || undefined,
        reference: depositRef.trim() || undefined,
        notes: depositNotes.trim() || undefined,
      });
      setDepositAmountInput(''); setDepositRef(''); setDepositNotes(''); setDepositDate(todayISO());
      await load('silent');
    } catch (err) {
      Alert.alert('Not confirmed', saleError(err, 'Failed to confirm the deposit.'));
    } finally { setDepositConfirming(false); }
  };

  const submitVoidConfirmation = async () => {
    if (!voidConfirmModal || voiding) return;
    if (!voidReason.trim()) { Alert.alert('Reason needed', 'Give a reason for voiding this confirmation.'); return; }
    setVoiding(true);
    try {
      await api.post(`/sale/deals/${id}/deposit-confirmations/${voidConfirmModal.confirmationId}/void`, {
        reason: voidReason.trim(),
      });
      setVoidConfirmModal(null); setVoidReason('');
      await load('silent');
    } catch (err) {
      Alert.alert('Not voided', saleError(err, 'Failed to void this confirmation.'));
    } finally { setVoiding(false); }
  };

  const openVoidPayment = (p: Payment) => {
    setVoidRefundRef(''); setVoidRefundConfirmed(false); setVoidPaymentModal(p);
  };

  const submitVoidPayment = async () => {
    if (!voidPaymentModal || voidingPayment) return;
    const trust = voidPaymentModal.collectionMethod === 'advocate_trust';
    if (trust && (!voidRefundConfirmed || !voidRefundRef.trim())) {
      Alert.alert('Refund details needed', 'Confirm the advocate refunded the buyer and give a reference.');
      return;
    }
    setVoidingPayment(true);
    try {
      await api.patch(
        `/sale/payments/${voidPaymentModal._id}/void`,
        trust ? { refundConfirmed: true, refundReference: voidRefundRef.trim() } : {},
      );
      setVoidPaymentModal(null);
      await load('silent');
    } catch (err) {
      Alert.alert('Not voided', saleError(err, 'Failed to void this payment.'));
    } finally { setVoidingPayment(false); }
  };

  const confirmPendingPayment = (p: Payment) => {
    if (confirmingPaymentId) return;
    Alert.alert('Confirm payment?', `Confirm ${fmtKES(p.amount)} as received. This posts it to the accounts.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Confirm',
        onPress: async () => {
          setConfirmingPaymentId(p._id);
          try {
            await api.patch(`/sale/payments/${p._id}/confirm`, {});
            await load('silent');
          } catch (err) {
            Alert.alert('Not confirmed', saleError(err, 'Failed to confirm this payment.'));
          } finally { setConfirmingPaymentId(null); }
        },
      },
    ]);
  };

  const attachEvidence = (p: Payment) => {
    if (evidenceUploadingId) return;
    Alert.alert('Attach Evidence', 'Attach a photo of the M-Pesa message or bank slip.', [
      { text: 'Take Photo', onPress: () => pickEvidence(p, 'camera') },
      { text: 'Choose from Library', onPress: () => pickEvidence(p, 'library') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const pickEvidence = async (p: Payment, source: 'camera' | 'library') => {
    const perm = source === 'camera'
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permission needed', `Allow access to your ${source === 'camera' ? 'camera' : 'photos'} to attach evidence.`);
      return;
    }
    const result = source === 'camera'
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.7 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
    if (result.canceled || !result.assets?.length) return;
    setEvidenceUploadingId(p._id);
    try {
      await uploadDocument(`/sale/payments/${p._id}/evidence`, result.assets[0].uri, { fieldName: 'document' });
      await load('silent');
    } catch (err) {
      Alert.alert('Not uploaded', saleError(err, 'Failed to attach evidence.'));
    } finally { setEvidenceUploadingId(null); }
  };

  const viewEvidence = async (att: PaymentAttachment) => {
    if (evidenceOpeningId) return;
    setEvidenceOpeningId(att._id);
    try {
      const token = await AsyncStorage.getItem(STORAGE_KEYS.AUTH_TOKEN);
      const destination = new File(Paths.cache, att.filename);
      const file = await File.downloadFileAsync(
        `${API_BASE_URL}/uploads/sale-documents/${att.filename}`,
        destination,
        { idempotent: true, headers: token ? { Authorization: `Bearer ${token}` } : undefined },
      );
      const available = await Sharing.isAvailableAsync();
      if (!available) throw new Error('Sharing is not available on this device.');
      await Sharing.shareAsync(file.uri, { dialogTitle: att.label || att.originalName || att.filename });
    } catch (err) {
      Alert.alert('Could not open', saleError(err, 'Failed to open this file.'));
    } finally { setEvidenceOpeningId(null); }
  };

  const deleteEvidence = (p: Payment, att: PaymentAttachment) => {
    Alert.alert('Remove evidence?', att.label || att.originalName || 'This file', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove', style: 'destructive',
        onPress: async () => {
          try {
            await api.delete(`/sale/payments/${p._id}/evidence/${att._id}`);
            await load('silent');
          } catch (err) {
            Alert.alert('Not removed', saleError(err, 'Failed to remove this file.'));
          }
        },
      },
    ]);
  };

  if (loading && !deal) return <MilikLoader fullscreen />;
  if (!deal) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <ErrorState message={error || `Could not load this ${T.saleDeal.toLowerCase()}.`} onRetry={() => load('initial')} />
      </SafeAreaView>
    );
  }

  const sc     = DEAL_STATUS_STYLE[deal.status] ?? DEAL_STATUS_STYLE.active;
  const paid   = Number(deal.totalPaid || 0);
  const pct    = dealPct(deal);
  const phone  = deal.buyer?.phone;
  const isActive = deal.status === 'active';
  const refCfg = REF_LABEL[payMethod] ?? { label: 'Reference', hint: 'Optional' };
  const locationText = [deal.listing?.location, deal.listing?.town].filter(Boolean).join(', ');

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={SC} />}
      >
        {/* a refresh that failed keeps the old data on screen, so say so */}
        {error ? <View style={{ marginHorizontal: -16 }}><ErrorBanner message={error} onRetry={() => load('refresh')} /></View> : null}

        {/* Hero */}
        <View style={styles.hero}>
          <View style={styles.heroTop}>
            <View style={{ flex: 1 }}>
              {deal.dealNumber ? <Text style={styles.heroNum}>{deal.dealNumber}</Text> : null}
              <Text style={styles.heroListing} numberOfLines={2}>{refName(deal.listing, 'title', 'listingNumber') || '—'}</Text>
              {locationText ? <Text style={styles.heroLoc} numberOfLines={1}>{locationText}</Text> : null}
            </View>
            <View style={[styles.badge, { backgroundColor: sc.color + '25' }]}>
              <Text style={[styles.badgeTxt, { color: sc.color }]}>{sc.label}</Text>
            </View>
          </View>

          <Text style={styles.heroLbl}>Agreed price</Text>
          <Text style={styles.heroPrice} numberOfLines={1} adjustsFontSizeToFit>{fmtKES(deal.agreedPrice)}</Text>

          <View style={styles.progressWrap}>
            <View style={styles.progressBg}>
              <View style={[styles.progressFill, { width: `${pct}%` }]} />
            </View>
            <Text style={styles.progressTxt}>{pct.toFixed(0)}%</Text>
          </View>

          <View style={styles.heroAmounts}>
            <View style={styles.heroAmt}>
              <Text style={styles.heroAmtVal} numberOfLines={1} adjustsFontSizeToFit>{fmtKES(paid)}</Text>
              <Text style={styles.heroAmtLbl}>Paid</Text>
            </View>
            <View style={styles.heroDivider} />
            <View style={styles.heroAmt}>
              <Text style={[styles.heroAmtVal, { color: balance > 0 ? '#FCA5A5' : '#6EE7B7' }]} numberOfLines={1} adjustsFontSizeToFit>{fmtKES(deal.status === 'cancelled' ? 0 : balance)}</Text>
              <Text style={styles.heroAmtLbl}>Balance</Text>
            </View>
          </View>
        </View>

        {/* Parties */}
        <View style={styles.card}>
          <Text style={styles.sectionLabel}>DETAILS</Text>
          <InfoRow icon="person-outline" label={T.saleBuyer} value={refName(deal.buyer, 'fullName') || '—'} />
          {phone ? (
            <TouchableOpacity onPress={() => Linking.openURL(`tel:${phone.replace(/[^\d+]/g, '')}`).catch(() => {})} activeOpacity={0.7}>
              <InfoRow icon="call-outline" label="Phone" value={phone} link />
            </TouchableOpacity>
          ) : null}
          {deal.buyer?.email ? <InfoRow icon="mail-outline" label="Email" value={deal.buyer.email} /> : null}
          <InfoRow icon="briefcase-outline" label={T.saleAgent} value={refName(deal.agent, 'fullName') || '—'} />
          {deal.dealDate ? <InfoRow icon="calendar-outline" label={`${T.saleDeal} date`} value={fmtDate(deal.dealDate)} /> : null}
          {deal.expectedClosingDate ? <InfoRow icon="flag-outline" label="Expected close" value={fmtDate(deal.expectedClosingDate)} /> : null}
          {deal.actualClosingDate ? <InfoRow icon="checkmark-done-outline" label="Closed on" value={fmtDate(deal.actualClosingDate)} /> : null}
          {deal.notes ? <InfoRow icon="document-text-outline" label="Notes" value={deal.notes} /> : null}
        </View>

        {/* Deposit-only */}
        {deal.collectionMode === 'deposit_only' ? (
          <View style={styles.card}>
            <Text style={styles.sectionLabel}>DEPOSIT-ONLY {T.saleDeal.toUpperCase()}</Text>
            <InfoRow icon="pricetag-outline" label="Deposit %" value={`${deal.depositPct ?? 0}%`} />
            <InfoRow icon="cash-outline" label="Deposit amount" value={fmtKES(deal.depositAmount || 0)} />
            {deal.programmeReference ? <InfoRow icon="bookmark-outline" label="Programme ref" value={deal.programmeReference} /> : null}
            <InfoRow
              icon="checkmark-done-outline"
              label="Confirmed"
              value={`${fmtKES((deal.depositConfirmations || []).filter(c => !c.voided).reduce((s, c) => s + Number(c.amount || 0), 0))} of ${fmtKES(deal.depositAmount || 0)}`}
            />

            {(deal.depositConfirmations || []).map(c => (
              <View key={c._id} style={[styles.rowLine, c.voided && { opacity: 0.5 }]}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.lineTitle}>{fmtDate(c.date)}{c.reference ? ` · ${c.reference}` : ''}</Text>
                  {c.notes ? <Text style={styles.lineSub}>{c.notes}</Text> : null}
                  {c.voided ? <Text style={[styles.lineSub, { color: '#DC2626' }]}>Voided{c.voidReason ? `: ${c.voidReason}` : ''}</Text> : null}
                </View>
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <Text style={[styles.lineAmt, c.voided && { textDecorationLine: 'line-through' }]}>{fmtMoney(c.amount)}</Text>
                  {!c.voided && isActive ? (
                    <TouchableOpacity onPress={() => { setVoidReason(''); setVoidConfirmModal({ confirmationId: c._id }); }}>
                      <Text style={styles.voidLinkTxt}>Void</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>
            ))}

            {isActive && !deal.depositCompletedAt ? (
              <View style={{ marginTop: 10, gap: 10 }}>
                <Text style={styles.label}>Confirm a deposit received</Text>
                <TextInput style={styles.input} value={depositAmountInput} onChangeText={t => setDepositAmountInput(cleanDecimal(t))}
                  placeholder="Amount (KES)" placeholderTextColor="#94A3B8" keyboardType="decimal-pad" />
                <DateField label="DATE CONFIRMED" value={depositDate} onChange={setDepositDate} required />
                <TextInput style={styles.input} value={depositRef} onChangeText={setDepositRef}
                  placeholder="Programme receipt reference" placeholderTextColor="#94A3B8" />
                <TextInput style={[styles.input, styles.textarea]} value={depositNotes} onChangeText={setDepositNotes}
                  placeholder="Notes (optional)" placeholderTextColor="#94A3B8" multiline numberOfLines={2} textAlignVertical="top" />
                <TouchableOpacity style={[styles.submitBtn, depositConfirming && { opacity: 0.6 }]} onPress={submitDepositConfirmation} disabled={depositConfirming}>
                  {depositConfirming ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.submitTxt}>Confirm Deposit</Text>}
                </TouchableOpacity>
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Legal status */}
        <View style={styles.card}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={styles.sectionLabel}>LEGAL STATUS</Text>
            {legalSaving ? <ActivityIndicator color={SC} size="small" /> : null}
          </View>
          <TouchableOpacity onPress={() => setLegalPickerOpen(o => !o)} activeOpacity={0.7}>
            <View style={styles.legalRow}>
              <Text style={styles.legalValue}>{LEGAL_STATUS_LABEL[deal.legalStatus?.status || 'not_prepared']}</Text>
              <Ionicons name={legalPickerOpen ? 'chevron-up' : 'chevron-down'} size={16} color="#94A3B8" />
            </View>
          </TouchableOpacity>
          {legalPickerOpen ? (
            <View style={styles.chipWrap}>
              {LEGAL_STATUSES.map(s => (
                <TouchableOpacity key={s} style={[styles.chip, deal.legalStatus?.status === s && styles.chipActive]} onPress={() => setLegalStatus(s)}>
                  <Text style={[styles.chipTxt, deal.legalStatus?.status === s && styles.chipTxtActive]}>{LEGAL_STATUS_LABEL[s]}</Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : null}
        </View>

        {/* Documents */}
        <View style={styles.card}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={styles.sectionLabel}>DOCUMENTS</Text>
            <TouchableOpacity onPress={attachDocument} disabled={docUploading} style={styles.addDocBtn}>
              {docUploading ? <ActivityIndicator color={SC} size="small" /> : (
                <>
                  <Ionicons name="add-circle-outline" size={16} color={SC} />
                  <Text style={styles.addDocTxt}>Attach</Text>
                </>
              )}
            </TouchableOpacity>
          </View>
          {(deal.documents || []).length === 0 ? (
            <Text style={styles.emptyTxt}>No documents attached.</Text>
          ) : (deal.documents || []).map(doc => (
            <View key={doc._id} style={styles.rowLine}>
              <TouchableOpacity style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }} onPress={() => viewDocument(doc)} disabled={docOpeningId === doc._id}>
                {docOpeningId === doc._id ? <ActivityIndicator color={SC} size="small" /> : <Ionicons name="document-outline" size={16} color="#64748B" />}
                <Text style={styles.lineTitle} numberOfLines={1}>{doc.label || doc.originalName || doc.filename}</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => deleteDocument(doc)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Ionicons name="trash-outline" size={16} color="#DC2626" />
              </TouchableOpacity>
            </View>
          ))}
        </View>

        {/* Schedule / Payments tabs */}
        <View style={styles.card}>
          <View style={styles.tabsInline}>
            <TouchableOpacity style={[styles.tabInline, tab === 'schedule' && styles.tabInlineActive]} onPress={() => setTab('schedule')}>
              <Text style={[styles.tabInlineTxt, tab === 'schedule' && styles.tabInlineTxtActive]}>Schedule ({schedule.length})</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.tabInline, tab === 'payments' && styles.tabInlineActive]} onPress={() => setTab('payments')}>
              <Text style={[styles.tabInlineTxt, tab === 'payments' && styles.tabInlineTxtActive]}>
                Payments ({payments.filter(p => p.status === 'paid').length})
              </Text>
            </TouchableOpacity>
          </View>

          {tab === 'schedule' && (
            scheduleErr ? <Text style={styles.errTxt}>{scheduleErr}</Text>
            : schedule.length === 0 ? <Text style={styles.emptyTxt}>No instalment schedule set.</Text>
            : schedule.map((s, i) => {
                const late  = s.status === 'upcoming' && new Date(s.dueDate).getTime() < Date.now();
                const style = SCHEDULE_STYLE[late ? 'overdue' : s.status] ?? SCHEDULE_STYLE.upcoming;
                return (
                  <View key={s._id} style={[styles.rowLine, i % 2 === 1 && { backgroundColor: '#F8FAFC' }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.lineTitle}>#{s.installmentNumber} · {fmtDate(s.dueDate)}</Text>
                      {s.description ? <Text style={styles.lineSub} numberOfLines={2}>{s.description}</Text> : null}
                    </View>
                    <View style={{ alignItems: 'flex-end', gap: 4 }}>
                      <Text style={styles.lineAmt}>{fmtMoney(s.expectedAmount)}</Text>
                      <View style={[styles.pill, { backgroundColor: style.bg }]}>
                        <Text style={[styles.pillTxt, { color: style.color }]}>{style.label}</Text>
                      </View>
                    </View>
                  </View>
                );
              })
          )}

          {tab === 'payments' && (
            paymentsErr ? <Text style={styles.errTxt}>{paymentsErr}</Text>
            : payments.length === 0 ? <Text style={styles.emptyTxt}>No payments recorded yet.</Text>
            : payments.map((p, i) => {
                const voided = p.status === 'cancelled';
                const pending = p.status === 'pending';
                const attachments = p.attachments || [];
                return (
                  <View key={p._id} style={[i % 2 === 1 && { backgroundColor: '#F8FAFC' }, { borderRadius: 8 }]}>
                    <View style={[styles.rowLine, voided && { opacity: 0.55 }]}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.lineTitle}>{fmtDate(p.paymentDate)}{p.paymentNumber ? ` · ${p.paymentNumber}` : ''}</Text>
                        <View style={styles.payTags}>
                          <View style={[styles.pill, { backgroundColor: '#F1F5F9' }]}><Text style={[styles.pillTxt, { color: '#64748B' }]}>{humanize(p.paymentType)}</Text></View>
                          <View style={[styles.pill, { backgroundColor: '#F1F5F9' }]}><Text style={[styles.pillTxt, { color: '#64748B' }]}>{PAYMENT_METHOD_LABEL[p.paymentMethod] || humanize(p.paymentMethod)}</Text></View>
                          {voided ? <View style={[styles.pill, { backgroundColor: '#FEE2E2' }]}><Text style={[styles.pillTxt, { color: '#DC2626' }]}>Voided</Text></View> : null}
                          {pending ? <View style={[styles.pill, { backgroundColor: '#FEF3C7' }]}><Text style={[styles.pillTxt, { color: '#D97706' }]}>Pending</Text></View> : null}
                        </View>
                        {p.reference ? <Text style={styles.lineSub}>Ref: {p.reference}</Text> : null}
                      </View>
                      <Text style={[styles.lineAmt, voided && { textDecorationLine: 'line-through' }]}>{fmtMoney(p.amount)}</Text>
                    </View>

                    {!voided ? (
                      <View style={styles.payActionsRow}>
                        {pending && paymentConfirmation === 'on_review' ? (
                          <TouchableOpacity onPress={() => confirmPendingPayment(p)} disabled={confirmingPaymentId === p._id} style={styles.payActionBtn}>
                            {confirmingPaymentId === p._id ? <ActivityIndicator color="#065F46" size="small" /> : <Text style={[styles.payActionTxt, { color: '#065F46' }]}>Confirm</Text>}
                          </TouchableOpacity>
                        ) : null}
                        <TouchableOpacity onPress={() => attachEvidence(p)} disabled={evidenceUploadingId === p._id} style={styles.payActionBtn}>
                          {evidenceUploadingId === p._id ? <ActivityIndicator color={SC} size="small" /> : <Text style={[styles.payActionTxt, { color: SC }]}>{attachments.length ? 'Add Evidence' : 'Attach Evidence'}</Text>}
                        </TouchableOpacity>
                        <TouchableOpacity onPress={() => openVoidPayment(p)} style={styles.payActionBtn}>
                          <Text style={[styles.payActionTxt, { color: '#DC2626' }]}>Void</Text>
                        </TouchableOpacity>
                      </View>
                    ) : null}

                    {attachments.length ? (
                      <View style={{ paddingHorizontal: 6, paddingBottom: 8, gap: 4 }}>
                        {attachments.map(att => (
                          <View key={att._id} style={styles.evidenceRow}>
                            <TouchableOpacity style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }} onPress={() => viewEvidence(att)} disabled={evidenceOpeningId === att._id}>
                              {evidenceOpeningId === att._id ? <ActivityIndicator color={SC} size="small" /> : <Ionicons name="receipt-outline" size={14} color="#64748B" />}
                              <Text style={styles.evidenceTxt} numberOfLines={1}>{att.label || att.originalName || att.filename}</Text>
                            </TouchableOpacity>
                            <TouchableOpacity onPress={() => deleteEvidence(p, att)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                              <Ionicons name="trash-outline" size={14} color="#DC2626" />
                            </TouchableOpacity>
                          </View>
                        ))}
                      </View>
                    ) : null}
                  </View>
                );
              })
          )}
        </View>
      </ScrollView>

      {/* Action bar */}
      {isActive && (
        <View style={styles.actionsWrap}>
          {deal.collectionMode !== 'deposit_only' && balance > 0.01 ? (
            <TouchableOpacity style={[styles.actionBtn, { backgroundColor: SC }]} onPress={openPayment} activeOpacity={0.85}>
              <Ionicons name="cash-outline" size={18} color="#fff" />
              <Text style={styles.actionTxt}>Record Payment</Text>
            </TouchableOpacity>
          ) : deal.collectionMode !== 'deposit_only' ? (
            <TouchableOpacity style={[styles.actionBtn, { backgroundColor: '#065F46' }, closing && { opacity: 0.6 }]} onPress={closeDeal} disabled={closing} activeOpacity={0.85}>
              {closing ? <ActivityIndicator color="#fff" size="small" /> : (
                <>
                  <Ionicons name="checkmark-done-outline" size={18} color="#fff" />
                  <Text style={styles.actionTxt}>Close {T.saleDeal}</Text>
                </>
              )}
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity style={styles.cancelLinkBtn} onPress={openCancelModal} activeOpacity={0.7}>
            <Text style={styles.cancelLinkTxt}>Cancel</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Payment Modal */}
      <Modal visible={payModal} animationType="slide" transparent onRequestClose={() => !saving && setPayModal(false)}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <TouchableOpacity style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' }} activeOpacity={1} onPress={() => !saving && setPayModal(false)} />
          <View style={[styles.paySheet, { maxHeight: height * 0.88 }]}>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <Text style={styles.paySheetTitle}>Record Payment</Text>
              <Text style={styles.paySheetSub}>{deal.dealNumber} · balance {fmtKES(balance)}</Text>

              <Text style={styles.label}>Amount (KES) *</Text>
              <View style={styles.amountRow}>
                <TextInput
                  style={[styles.input, { flex: 1 }]} value={payAmount}
                  onChangeText={t => setPayAmount(cleanDecimal(t))}
                  placeholder="0.00" placeholderTextColor="#94A3B8" keyboardType="decimal-pad"
                />
                <TouchableOpacity style={styles.fullBtn} onPress={() => setPayAmount(String(round2(balance)))}>
                  <Text style={styles.fullBtnTxt}>Full balance</Text>
                </TouchableOpacity>
              </View>

              <Text style={styles.label}>Payment type</Text>
              <ChipRow items={PAYMENT_TYPES.map(t => ({ key: t, label: humanize(t) }))} value={payType} onChange={setPayType} />

              <Text style={styles.label}>Payment method</Text>
              <ChipRow items={PAYMENT_METHODS.map(m => ({ key: m, label: PAYMENT_METHOD_LABEL[m] }))} value={payMethod} onChange={changeMethod} />

              <Text style={styles.label}>Receiving cashbook{cashbooks.length ? ' *' : ''}</Text>
              {cashbooksLoading ? <ActivityIndicator color={SC} style={{ alignSelf: 'flex-start', marginBottom: 12 }} />
              : cashbooks.length ? (
                <ChipRow items={cashbooks.map(c => ({ key: c._id, label: c.name || c.code || 'Cashbook' }))} value={cashbookId} onChange={setCashbookId} />
              ) : (
                <TouchableOpacity onPress={loadCashbooks} style={{ marginBottom: 12 }}>
                  <Text style={styles.errTxtLeft}>
                    {cashbooksErr ? `${cashbooksErr} Tap to retry.` : 'No cashbook account found. The payment will post to the default sales account. Tap to reload.'}
                  </Text>
                </TouchableOpacity>
              )}

              <View style={{ marginBottom: 12 }}>
                <DateField label="DATE RECEIVED" value={payDate} onChange={setPayDate} required />
              </View>

              <Text style={styles.label}>{refCfg.label}</Text>
              <TextInput style={[styles.input, { marginBottom: 12 }]} value={payRef} onChangeText={setPayRef}
                placeholder={refCfg.hint} placeholderTextColor="#94A3B8" autoCapitalize="characters" />

              <Text style={styles.label}>Notes</Text>
              <TextInput style={[styles.input, styles.textarea, { marginBottom: 16 }]} value={payNotes} onChangeText={setPayNotes}
                placeholder="Optional notes..." placeholderTextColor="#94A3B8" multiline numberOfLines={2} textAlignVertical="top" />

              <TouchableOpacity style={[styles.submitBtn, saving && { opacity: 0.6 }]} onPress={recordPayment} disabled={saving} activeOpacity={0.85}>
                {saving ? <ActivityIndicator color="#fff" size="small" /> : (
                  <>
                    <Ionicons name="cash-outline" size={18} color="#fff" />
                    <Text style={styles.submitTxt}>Save Payment</Text>
                  </>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Cancel deal modal */}
      <Modal visible={cancelModal} transparent animationType="fade" onRequestClose={() => !cancelling && setCancelModal(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Cancel {T.saleDeal}?</Text>
            {deal.collectionMode === 'deposit_only' ? (
              <View style={{ gap: 8 }}>
                <Text style={styles.label}>Deposit already paid</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity style={[styles.chip, depositAction === 'void' && styles.chipActive]} onPress={() => setDepositAction('void')}>
                    <Text style={[styles.chipTxt, depositAction === 'void' && styles.chipTxtActive]}>Void deposits</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.chip, depositAction === 'forfeit' && styles.chipActive]} onPress={() => setDepositAction('forfeit')}>
                    <Text style={[styles.chipTxt, depositAction === 'forfeit' && styles.chipTxtActive]}>Forfeit as income</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}
            <TextInput
              style={styles.modalInput}
              placeholder="Reason (optional)"
              placeholderTextColor="#94A3B8"
              value={cancelReason}
              onChangeText={setCancelReason}
              multiline numberOfLines={3} textAlignVertical="top"
            />
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.modalCancelBtn} onPress={() => setCancelModal(false)}>
                <Text style={styles.modalCancelTxt}>Back</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.modalSaveBtn, cancelling && { opacity: 0.6 }]} onPress={submitCancel} disabled={cancelling}>
                {cancelling ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.modalSaveTxt}>Cancel {T.saleDeal}</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Void deposit confirmation modal */}
      <Modal visible={!!voidConfirmModal} transparent animationType="fade" onRequestClose={() => !voiding && setVoidConfirmModal(null)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Void this confirmation?</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="Reason (required)"
              placeholderTextColor="#94A3B8"
              value={voidReason}
              onChangeText={setVoidReason}
              multiline numberOfLines={3} textAlignVertical="top"
              autoFocus
            />
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.modalCancelBtn} onPress={() => setVoidConfirmModal(null)}>
                <Text style={styles.modalCancelTxt}>Back</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.modalSaveBtn, voiding && { opacity: 0.6 }]} onPress={submitVoidConfirmation} disabled={voiding}>
                {voiding ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.modalSaveTxt}>Void</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      {/* Void payment modal */}
      <Modal visible={!!voidPaymentModal} transparent animationType="fade" onRequestClose={() => !voidingPayment && setVoidPaymentModal(null)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Void this payment?</Text>
            {voidPaymentModal?.collectionMethod === 'advocate_trust' ? (
              <View style={{ gap: 10 }}>
                <Text style={styles.lineSub}>This payment was collected into an advocate's trust account. Voiding it represents a real refund the advocate must have already made to the buyer.</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Refund reference"
                  placeholderTextColor="#94A3B8"
                  value={voidRefundRef}
                  onChangeText={setVoidRefundRef}
                />
                <TouchableOpacity style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} onPress={() => setVoidRefundConfirmed(v => !v)}>
                  <Ionicons name={voidRefundConfirmed ? 'checkbox' : 'square-outline'} size={20} color={voidRefundConfirmed ? SC : '#94A3B8'} />
                  <Text style={{ flex: 1, fontSize: 12, color: '#475569' }}>I confirm the advocate has refunded the buyer</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <Text style={styles.lineSub}>This reverses its posting to the accounts.</Text>
            )}
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.modalCancelBtn} onPress={() => setVoidPaymentModal(null)}>
                <Text style={styles.modalCancelTxt}>Back</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.modalSaveBtn, voidingPayment && { opacity: 0.6 }]} onPress={submitVoidPayment} disabled={voidingPayment}>
                {voidingPayment ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.modalSaveTxt}>Void Payment</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function ChipRow({ items, value, onChange }: { items: { key: string; label: string }[]; value: string; onChange: (k: string) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ marginBottom: 12, flexGrow: 0 }}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {items.map(it => (
          <TouchableOpacity key={it.key} style={[styles.chip, value === it.key && styles.chipActive]} onPress={() => onChange(it.key)}>
            <Text style={[styles.chipTxt, value === it.key && styles.chipTxtActive]}>{it.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </ScrollView>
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
  badge:       { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, alignSelf: 'flex-start' },
  badgeTxt:    { fontSize: 11, fontWeight: '800' },

  progressWrap: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  progressBg:   { flex: 1, height: 6, backgroundColor: 'rgba(255,255,255,0.2)', borderRadius: 3, overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: '#6EE7B7', borderRadius: 3 },
  progressTxt:  { fontSize: 11, fontWeight: '700', color: 'rgba(255,255,255,0.75)', width: 36, textAlign: 'right' },

  heroAmounts: { flexDirection: 'row', alignItems: 'center', marginTop: 6 },
  heroAmt:     { flex: 1 },
  heroAmtVal:  { fontSize: 15, fontWeight: '900', color: '#fff' },
  heroAmtLbl:  { fontSize: 10, color: 'rgba(255,255,255,0.6)', marginTop: 2 },
  heroDivider: { width: 1, height: 32, backgroundColor: 'rgba(255,255,255,0.2)', marginHorizontal: 16 },

  card: { backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', padding: 16, gap: 10 },
  sectionLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1.2, color: '#94A3B8' },

  infoRow:   { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  infoLabel: { fontSize: 12, color: '#94A3B8', width: 96 },
  infoValue: { flex: 1, fontSize: 13, fontWeight: '600', color: '#0F172A' },

  tabsInline:        { flexDirection: 'row', backgroundColor: '#F1F5F9', borderRadius: 10, padding: 3 },
  tabInline:         { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: 'center' },
  tabInlineActive:   { backgroundColor: '#fff' },
  tabInlineTxt:      { fontSize: 12, fontWeight: '700', color: '#94A3B8' },
  tabInlineTxtActive:{ color: SC },
  emptyTxt:  { fontSize: 13, color: '#94A3B8', textAlign: 'center', paddingVertical: 12 },
  errTxt:    { fontSize: 13, color: '#B91C1C', textAlign: 'center', paddingVertical: 12, lineHeight: 18 },
  errTxtLeft:{ fontSize: 12, color: '#B45309', lineHeight: 17 },

  rowLine:   { flexDirection: 'row', gap: 10, paddingVertical: 10, paddingHorizontal: 6, borderRadius: 8 },
  lineTitle: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  lineSub:   { fontSize: 11, color: '#94A3B8', marginTop: 2 },
  lineAmt:   { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  payTags:   { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  pill:      { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6 },
  pillTxt:   { fontSize: 10, fontWeight: '800' },

  payActionsRow: { flexDirection: 'row', gap: 14, paddingHorizontal: 6, paddingBottom: 8, marginTop: -4 },
  payActionBtn:  { paddingVertical: 2 },
  payActionTxt:  { fontSize: 11, fontWeight: '700' },
  evidenceRow:   { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#F1F5F9', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 6 },
  evidenceTxt:   { flex: 1, fontSize: 11, fontWeight: '600', color: '#475569' },

  actionsWrap: { borderTopWidth: 1, borderTopColor: '#E2E8F0', backgroundColor: '#fff', padding: 16, flexDirection: 'row', gap: 8, alignItems: 'center' },
  actionBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 12, paddingVertical: 14 },
  actionTxt: { fontSize: 14, fontWeight: '800', color: '#fff' },
  cancelLinkBtn: { paddingHorizontal: 12, paddingVertical: 14 },
  cancelLinkTxt: { fontSize: 13, fontWeight: '700', color: '#94A3B8' },

  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  legalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 },
  legalValue: { fontSize: 14, fontWeight: '700', color: '#0F172A' },

  addDocBtn: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  addDocTxt: { fontSize: 12, fontWeight: '800', color: SC },
  voidLinkTxt: { fontSize: 11, fontWeight: '700', color: '#DC2626' },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  modalCard:    { backgroundColor: '#fff', borderRadius: 16, padding: 20, gap: 14, width: '100%' },
  modalTitle:   { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  modalInput: {
    backgroundColor: '#F8FAFC', borderRadius: 10, borderWidth: 1.5, borderColor: '#E2E8F0',
    paddingHorizontal: 12, paddingVertical: 11, fontSize: 14, color: '#0F172A', minHeight: 80,
  },
  modalActions:   { flexDirection: 'row', gap: 10, justifyContent: 'flex-end' },
  modalCancelBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10 },
  modalCancelTxt: { fontSize: 13, fontWeight: '700', color: '#94A3B8' },
  modalSaveBtn:   { backgroundColor: SC, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 10 },
  modalSaveTxt:   { fontSize: 13, fontWeight: '700', color: '#fff' },

  // Modal
  paySheet: { backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 28 },
  paySheetTitle: { fontSize: 18, fontWeight: '900', color: '#0F172A' },
  paySheetSub:   { fontSize: 12, color: '#94A3B8', marginBottom: 14, marginTop: 2 },
  label: { fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 6 },
  input: {
    backgroundColor: '#F8FAFC', borderRadius: 10, borderWidth: 1.5, borderColor: '#E2E8F0',
    paddingHorizontal: 12, paddingVertical: 11, fontSize: 14, color: '#0F172A',
  },
  textarea: { minHeight: 64, paddingTop: 11 },
  amountRow: { flexDirection: 'row', gap: 8, marginBottom: 12, alignItems: 'center' },
  fullBtn:   { paddingHorizontal: 12, paddingVertical: 12, borderRadius: 10, backgroundColor: SC + '15' },
  fullBtnTxt:{ fontSize: 12, fontWeight: '800', color: SC },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, backgroundColor: '#fff', borderWidth: 1.5, borderColor: '#E2E8F0' },
  chipActive:    { backgroundColor: SC + '15', borderColor: SC },
  chipTxt:       { fontSize: 12, fontWeight: '600', color: '#475569' },
  chipTxtActive: { color: SC, fontWeight: '700' },
  submitBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: SC, borderRadius: 14, paddingVertical: 14 },
  submitTxt: { fontSize: 15, fontWeight: '800', color: '#fff' },
});

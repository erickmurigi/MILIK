import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, RefreshControl, ActivityIndicator, Linking, KeyboardAvoidingView, Platform, useWindowDimensions } from 'react-native';
import Modal from '../../../../components/milik/Modal';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import api, { getAllPages } from '../../../../services/api';
import { getAssetAccountChoices } from '../../../../services/lookups';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { DateField } from '../../../../components/ui/DateField';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SummaryHeader, Section, KeyValue, ActionBar, Button, IconButton, StatusPill, Segmented, Notice,
  ErrorState, ReasonSheet, TextField, FieldLabel, theme, tones,
  SheetFoot,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { useApprovals } from '../../../../hooks/useApprovals';
import { useSaleSettings } from '../../../../hooks/useSaleSettings';
import { cleanDecimal, fmtDate, fmtKES, fmtMoney, todayISO } from '../../../../utils/pmsFormat';
import { preferredCashbook, round2, type Cashbook } from '../../../../utils/carwash';
import { uploadDocument } from '../../../../utils/uploadDocument';
import { API_BASE_URL, STORAGE_KEYS } from '../../../../constants';
import {
  DEAL_STATUS_STYLE, LEGAL_STATUSES, LEGAL_STATUS_LABEL, PAYMENT_METHODS, PAYMENT_METHOD_LABEL, PAYMENT_TYPES,
  dealBalance, dealPct, humanize, refName, saleError,
} from '../../../../utils/sales';
import { milikAlert } from '../../../../components/milik/dialog';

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
  createdBy?:    string | { _id?: string } | null;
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

const SCHEDULE_STYLE: Record<string, { tone: Tone; label: string }> = {
  paid:     { tone: 'success', label: 'Paid'     },
  waived:   { tone: 'info',    label: 'Waived'   },
  overdue:  { tone: 'danger',  label: 'Overdue'  },
  upcoming: { tone: 'neutral', label: 'Upcoming' },
};

export default function DealDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { height } = useWindowDimensions();
  const { terms: T, paymentConfirmation } = useSaleSettings();
  const { can, selfBlock } = useApprovals();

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
      getAllPages('/sale/payments', { deal: id }),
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
      const rows = await getAssetAccountChoices();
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
    if (!Number.isFinite(amt) || amt <= 0) { milikAlert('Amount needed', 'Enter the amount received.'); return; }
    if (amt > balance + 0.01) {
      milikAlert('Too much', `The balance on this ${T.saleDeal.toLowerCase()} is ${fmtKES(balance)}. A payment cannot be more than that.`);
      return;
    }
    if (cashbooks.length > 0 && !cashbookId) { milikAlert('Cashbook needed', 'Choose the cashbook this payment goes into.'); return; }
    const cb = cashbooks.find(c => c._id === cashbookId);

    milikAlert(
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
              milikAlert('Payment not recorded', saleError(err, 'Failed to record the payment.'));
            } finally { savingRef.current = false; setSaving(false); }
          },
        },
      ],
    );
  };

  const closeDeal = () => {
    if (!deal || closing) return;
    milikAlert(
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
              milikAlert('Could not close', saleError(err, `Failed to close the ${T.saleDeal.toLowerCase()}.`));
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
      milikAlert(`Could not cancel`, saleError(err, `Failed to cancel the ${T.saleDeal.toLowerCase()}.`));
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
      milikAlert('Not updated', saleError(err, 'Failed to update the legal status.'));
    } finally { setLegalSaving(false); }
  };

  const attachDocument = () => {
    if (docUploading) return;
    milikAlert('Attach Document', 'Documents are attached as photos (e.g. a scan of a signed page).', [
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
      milikAlert('Permission needed', `Allow access to your ${source === 'camera' ? 'camera' : 'photos'} to attach a document.`);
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
      milikAlert('Not uploaded', saleError(err, 'Failed to attach the document.'));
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
      milikAlert('Could not open', saleError(err, 'Failed to open this document.'));
    } finally { setDocOpeningId(null); }
  };

  const deleteDocument = (doc: DealDocument) => {
    milikAlert('Remove document?', doc.label || doc.originalName || 'This document', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove', style: 'destructive',
        onPress: async () => {
          try {
            await api.delete(`/sale/deals/${id}/documents/${doc._id}`);
            await load('silent');
          } catch (err) {
            milikAlert('Not removed', saleError(err, 'Failed to remove this document.'));
          }
        },
      },
    ]);
  };

  const submitDepositConfirmation = async () => {
    if (!deal || depositConfirming) return;
    const amt = round2(parseFloat(depositAmountInput));
    if (!Number.isFinite(amt) || amt <= 0) { milikAlert('Amount needed', 'Enter the deposit amount confirmed.'); return; }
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
      milikAlert('Not confirmed', saleError(err, 'Failed to confirm the deposit.'));
    } finally { setDepositConfirming(false); }
  };

  const submitVoidConfirmation = async (voidReason: string) => {
    if (!voidConfirmModal || voiding) return;
    if (!voidReason.trim()) { milikAlert('Reason needed', 'Give a reason for voiding this confirmation.'); return; }
    setVoiding(true);
    try {
      await api.post(`/sale/deals/${id}/deposit-confirmations/${voidConfirmModal.confirmationId}/void`, {
        reason: voidReason.trim(),
      });
      setVoidConfirmModal(null);
      await load('silent');
    } catch (err) {
      milikAlert('Not voided', saleError(err, 'Failed to void this confirmation.'));
    } finally { setVoiding(false); }
  };

  const openVoidPayment = (p: Payment) => {
    setVoidRefundRef(''); setVoidRefundConfirmed(false); setVoidPaymentModal(p);
  };

  const submitVoidPayment = async () => {
    if (!voidPaymentModal || voidingPayment) return;
    const trust = voidPaymentModal.collectionMethod === 'advocate_trust';
    if (trust && (!voidRefundConfirmed || !voidRefundRef.trim())) {
      milikAlert('Refund details needed', 'Confirm the advocate refunded the buyer and give a reference.');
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
      milikAlert('Not voided', saleError(err, 'Failed to void this payment.'));
    } finally { setVoidingPayment(false); }
  };

  const confirmPendingPayment = (p: Payment) => {
    if (confirmingPaymentId) return;
    milikAlert('Confirm payment?', `Confirm ${fmtKES(p.amount)} as received. This posts it to the accounts.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Confirm',
        onPress: async () => {
          setConfirmingPaymentId(p._id);
          try {
            await api.patch(`/sale/payments/${p._id}/confirm`, {});
            await load('silent');
          } catch (err) {
            milikAlert('Not confirmed', saleError(err, 'Failed to confirm this payment.'));
          } finally { setConfirmingPaymentId(null); }
        },
      },
    ]);
  };

  const attachEvidence = (p: Payment) => {
    if (evidenceUploadingId) return;
    milikAlert('Attach Evidence', 'Attach a photo of the M-Pesa message or bank slip.', [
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
      milikAlert('Permission needed', `Allow access to your ${source === 'camera' ? 'camera' : 'photos'} to attach evidence.`);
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
      milikAlert('Not uploaded', saleError(err, 'Failed to attach evidence.'));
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
      milikAlert('Could not open', saleError(err, 'Failed to open this file.'));
    } finally { setEvidenceOpeningId(null); }
  };

  const deleteEvidence = (p: Payment, att: PaymentAttachment) => {
    milikAlert('Remove evidence?', att.label || att.originalName || 'This file', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove', style: 'destructive',
        onPress: async () => {
          try {
            await api.delete(`/sale/payments/${p._id}/evidence/${att._id}`);
            await load('silent');
          } catch (err) {
            milikAlert('Not removed', saleError(err, 'Failed to remove this file.'));
          }
        },
      },
    ]);
  };

  if (loading && !deal) return <MilikLoader fullscreen />;
  if (!deal) {
    return <Screen><ErrorState message={error || `Could not load this ${T.saleDeal.toLowerCase()}.`} onRetry={() => load('initial')} /></Screen>;
  }

  const sc     = DEAL_STATUS_STYLE[deal.status] ?? DEAL_STATUS_STYLE.active;
  const paid   = Number(deal.totalPaid || 0);
  const pct    = dealPct(deal);
  const phone  = deal.buyer?.phone;
  const isActive = deal.status === 'active';
  const refCfg = REF_LABEL[payMethod] ?? { label: 'Reference', hint: 'Optional' };
  const locationText = [deal.listing?.location, deal.listing?.town].filter(Boolean).join(', ');
  const shownBalance = deal.status === 'cancelled' ? 0 : balance;
  const docs = deal.documents || [];
  const confirmations = deal.depositConfirmations || [];
  const confirmedTotal = confirmations.filter(c => !c.voided).reduce((t, c) => t + Number(c.amount || 0), 0);

  // Rights as the server checks them.
  const canProcessDeal    = can('sale-deals', 'process', 'propertySale');
  const canConfirmPayment = can('sale-payments', 'process', 'propertySale');
  const canUpdatePayment  = can('sale-payments', 'update', 'propertySale');
  const showRecord = isActive && deal.collectionMode !== 'deposit_only' && balance > 0.01;
  const showClose  = isActive && deal.collectionMode !== 'deposit_only' && balance <= 0.01;
  const dealNote   = isActive && !canProcessDeal
    ? `You don't have the right to ${showClose ? 'close or cancel' : 'cancel'} ${T.saleDeals.toLowerCase()}.`
    : '';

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
          overline={deal.dealNumber}
          title={refName(deal.listing, 'title', 'listingNumber') || '—'}
          subtitle={locationText || undefined}
          status={sc.label}
          statusTone={sc.tone}
          amount={fmtKES(deal.agreedPrice)}
          amountCaption="agreed price"
          meta={[
            { icon: 'person-outline', text: refName(deal.buyer, 'fullName') || null },
            { icon: 'calendar-outline', text: deal.dealDate ? fmtDate(deal.dealDate) : null },
          ]}
        />

        {/* Collection */}
        <Section title="Collection">
          <View style={styles.progressRow}>
            <View style={styles.bar}><View style={[styles.barFill, { width: `${pct}%` }]} /></View>
            <Text style={styles.progressTxt}>{pct.toFixed(0)}% paid</Text>
          </View>
          <KeyValue label="Paid" value={fmtKES(paid)} tone={paid > 0 ? 'success' : undefined} />
          <KeyValue label="Balance" value={fmtKES(shownBalance)} tone={shownBalance > 0 ? 'danger' : 'success'} strong last />
        </Section>

        {/* Parties */}
        <Section title="Details">
          <KeyValue label={T.saleBuyer} value={refName(deal.buyer, 'fullName') || '—'} />
          {phone ? (
            <KeyValue label="Phone" value={phone} onPress={() => Linking.openURL(`tel:${phone.replace(/[^\d+]/g, '')}`).catch(() => {})} />
          ) : null}
          <KeyValue label="Email" value={deal.buyer?.email} />
          <KeyValue label={T.saleAgent} value={refName(deal.agent, 'fullName') || '—'} />
          <KeyValue label={`${T.saleDeal} date`} value={deal.dealDate ? fmtDate(deal.dealDate) : ''} />
          <KeyValue label="Expected close" value={deal.expectedClosingDate ? fmtDate(deal.expectedClosingDate) : ''} />
          <KeyValue label="Closed on" value={deal.actualClosingDate ? fmtDate(deal.actualClosingDate) : ''} last={!deal.notes} />
          {deal.notes ? <Text style={styles.notes}>{deal.notes}</Text> : null}
        </Section>

        {/* Deposit-only */}
        {deal.collectionMode === 'deposit_only' ? (
          <Section title={`Deposit-only ${T.saleDeal.toLowerCase()}`}>
            <KeyValue label="Deposit" value={`${deal.depositPct ?? 0}% · ${fmtKES(deal.depositAmount || 0)}`} />
            <KeyValue label="Programme ref" value={deal.programmeReference} />
            <KeyValue label="Confirmed" value={`${fmtKES(confirmedTotal)} of ${fmtKES(deal.depositAmount || 0)}`} strong last={!confirmations.length && !(isActive && !deal.depositCompletedAt)} />

            {confirmations.map(c => (
              <View key={c._id} style={[styles.line, styles.lineTop, c.voided && { opacity: 0.55 }]}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.lineTitle}>{fmtDate(c.date)}{c.reference ? ` · ${c.reference}` : ''}</Text>
                  {c.notes ? <Text style={styles.lineSub}>{c.notes}</Text> : null}
                  {c.voided ? <Text style={[styles.lineSub, { color: tones.danger.fg }]}>Voided{c.voidReason ? `: ${c.voidReason}` : ''}</Text> : null}
                </View>
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <Text style={[styles.lineAmt, c.voided && styles.strike]}>{fmtMoney(c.amount)}</Text>
                  {!c.voided && isActive && canProcessDeal ? (
                    <Pressable hitSlop={10} onPress={() => setVoidConfirmModal({ confirmationId: c._id })} accessibilityLabel="Void confirmation">
                      <Text style={styles.dangerLink}>Void</Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            ))}

            {isActive && !deal.depositCompletedAt ? (
              <View style={[styles.form, styles.lineTop]}>
                <FieldLabel label="Confirm a deposit received" />
                <TextField label="Amount" required prefix="KES" value={depositAmountInput} onChangeText={t => setDepositAmountInput(cleanDecimal(t))}
                  placeholder="0.00" keyboardType="decimal-pad" />
                <DateField label="Date confirmed" value={depositDate} onChange={setDepositDate} required />
                <TextField label="Programme receipt reference" value={depositRef} onChangeText={setDepositRef} placeholder="Optional" />
                <TextField label="Notes" value={depositNotes} onChangeText={setDepositNotes} placeholder="Optional" multiline />
                <Button title="Confirm deposit" icon="checkmark" loading={depositConfirming} onPress={submitDepositConfirmation} />
              </View>
            ) : null}
          </Section>
        ) : null}

        {/* Legal status */}
        <Section title="Legal status" right={legalSaving ? <ActivityIndicator color={theme.color.primary} size="small" /> : undefined}>
          <KeyValue
            label="Status"
            value={LEGAL_STATUS_LABEL[deal.legalStatus?.status || 'not_prepared']}
            onPress={() => setLegalPickerOpen(o => !o)}
            last={!legalPickerOpen}
          />
          {legalPickerOpen ? (
            <View style={styles.chipWrap}>
              {LEGAL_STATUSES.map(st => (
                <Chip key={st} label={LEGAL_STATUS_LABEL[st]} active={deal.legalStatus?.status === st} onPress={() => setLegalStatus(st)} />
              ))}
            </View>
          ) : null}
        </Section>

        {/* Documents */}
        <Section
          title={`Documents${docs.length ? ` · ${docs.length}` : ''}`}
          right={docUploading ? <ActivityIndicator color={theme.color.primary} size="small" /> : (
            <Pressable hitSlop={10} onPress={attachDocument} style={styles.headLink} accessibilityRole="button">
              <Ionicons name="add" size={15} color={theme.color.primary} />
              <Text style={styles.headLinkTxt}>Attach</Text>
            </Pressable>
          )}
        >
          {docs.length === 0 ? (
            <Text style={styles.empty}>No documents attached.</Text>
          ) : docs.map((doc, i) => (
            <View key={doc._id} style={[styles.line, i > 0 && styles.lineTop]}>
              <Pressable style={styles.docMain} onPress={() => viewDocument(doc)} disabled={docOpeningId === doc._id}>
                {docOpeningId === doc._id ? <ActivityIndicator color={theme.color.primary} size="small" /> : <Ionicons name="document-outline" size={16} color={theme.color.textMuted} />}
                <Text style={[styles.lineTitle, styles.linkTxt]} numberOfLines={1}>{doc.label || doc.originalName || doc.filename}</Text>
              </Pressable>
              <IconButton icon="trash-outline" tone="danger" label="Remove document" onPress={() => deleteDocument(doc)} />
            </View>
          ))}
        </Section>

        {/* Schedule / Payments */}
        <Section padded={false}>
          <Segmented
            items={[
              { key: 'schedule', label: `Schedule · ${schedule.length}` },
              { key: 'payments', label: `Payments · ${payments.filter(p => p.status === 'paid').length}` },
            ] as const}
            value={tab}
            onChange={setTab}
          />
          <View style={styles.tabBody}>
            {tab === 'schedule' && (
              scheduleErr ? <Text style={styles.err}>{scheduleErr}</Text>
              : schedule.length === 0 ? <Text style={styles.empty}>No instalment schedule set.</Text>
              : schedule.map((it, i) => {
                  const late = it.status === 'upcoming' && new Date(it.dueDate).getTime() < Date.now();
                  const st = SCHEDULE_STYLE[late ? 'overdue' : it.status] ?? SCHEDULE_STYLE.upcoming;
                  return (
                    <View key={it._id} style={[styles.line, i > 0 && styles.lineTop]}>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.lineTitle}>#{it.installmentNumber} · {fmtDate(it.dueDate)}</Text>
                        {it.description ? <Text style={styles.lineSub} numberOfLines={2}>{it.description}</Text> : null}
                      </View>
                      <View style={{ alignItems: 'flex-end', gap: 4 }}>
                        <Text style={styles.lineAmt}>{fmtMoney(it.expectedAmount)}</Text>
                        <StatusPill label={st.label} tone={st.tone} size="sm" />
                      </View>
                    </View>
                  );
                })
            )}

            {tab === 'payments' && (
              paymentsErr ? <Text style={styles.err}>{paymentsErr}</Text>
              : payments.length === 0 ? <Text style={styles.empty}>No payments recorded yet.</Text>
              : payments.map((p, i) => {
                  const voided = p.status === 'cancelled';
                  const pending = p.status === 'pending';
                  const attachments = p.attachments || [];
                  const onReview = pending && paymentConfirmation === 'on_review';
                  const showConfirm = onReview && canConfirmPayment;
                  const own = showConfirm ? selfBlock(p.createdBy, 'payment') : '';
                  return (
                    <View key={p._id} style={[styles.pay, i > 0 && styles.lineTop]}>
                      <View style={[styles.payTop, voided && { opacity: 0.55 }]}>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={styles.lineTitle} numberOfLines={1}>{fmtDate(p.paymentDate)}{p.paymentNumber ? ` · ${p.paymentNumber}` : ''}</Text>
                          <Text style={styles.lineSub} numberOfLines={1}>
                            {[humanize(p.paymentType), PAYMENT_METHOD_LABEL[p.paymentMethod] || humanize(p.paymentMethod), p.reference ? `Ref ${p.reference}` : ''].filter(Boolean).join(' · ')}
                          </Text>
                        </View>
                        <View style={{ alignItems: 'flex-end', gap: 4 }}>
                          <Text style={[styles.lineAmt, voided && styles.strike]}>{fmtMoney(p.amount)}</Text>
                          {voided ? <StatusPill label="Voided" tone="danger" size="sm" /> : pending ? <StatusPill label="Pending" tone="warning" size="sm" /> : null}
                        </View>
                      </View>

                      {!voided ? (
                        <View style={styles.payActions}>
                          {showConfirm ? (
                            <Button compact title="Confirm" icon="checkmark" variant="approve" disabled={!!own} loading={confirmingPaymentId === p._id} onPress={() => confirmPendingPayment(p)} />
                          ) : null}
                          {canUpdatePayment ? (
                            <Button compact title={attachments.length ? 'Add evidence' : 'Attach evidence'} icon="attach-outline" variant="outline" loading={evidenceUploadingId === p._id} onPress={() => attachEvidence(p)} />
                          ) : null}
                          {canUpdatePayment ? <Button compact title="Void" variant="danger" onPress={() => openVoidPayment(p)} /> : null}
                        </View>
                      ) : null}
                      {own ? <Text style={styles.blocked}>{own}</Text> : null}
                      {onReview && !canConfirmPayment ? (
                        <Text style={styles.blocked}>Waiting for someone with the right to confirm payments.</Text>
                      ) : null}

                      {attachments.map(att => (
                        <View key={att._id} style={styles.evidence}>
                          <Pressable style={styles.docMain} onPress={() => viewEvidence(att)} disabled={evidenceOpeningId === att._id}>
                            {evidenceOpeningId === att._id ? <ActivityIndicator color={theme.color.primary} size="small" /> : <Ionicons name="receipt-outline" size={14} color={theme.color.textMuted} />}
                            <Text style={[styles.evidenceTxt, styles.linkTxt]} numberOfLines={1}>{att.label || att.originalName || att.filename}</Text>
                          </Pressable>
                          {canUpdatePayment ? <IconButton icon="trash-outline" tone="danger" label="Remove evidence" onPress={() => deleteEvidence(p, att)} /> : null}
                        </View>
                      ))}
                    </View>
                  );
                })
            )}
          </View>
        </Section>
      </ScrollView>

      {isActive ? (
        <ActionBar note={dealNote || undefined}>
          {canProcessDeal ? <Button title="Cancel" variant="danger" onPress={openCancelModal} /> : null}
          {showRecord ? <Button title="Record payment" icon="cash-outline" flex onPress={openPayment} /> : null}
          {showClose && canProcessDeal ? (
            <Button title={`Close ${T.saleDeal.toLowerCase()}`} icon="checkmark-done-outline" variant="approve" flex loading={closing} onPress={closeDeal} />
          ) : null}
        </ActionBar>
      ) : null}

      {/* Payment sheet */}
      <Modal visible={payModal} animationType="slide" transparent onRequestClose={() => !saving && setPayModal(false)}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable style={styles.backdrop} onPress={() => !saving && setPayModal(false)} accessibilityLabel="Close" />
          <View style={[styles.sheet, { maxHeight: height * 0.9 }]}>
            <View style={styles.grip} />
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={styles.sheetBody}>
              <View>
                <Text style={theme.type.title}>Record payment</Text>
                <Text style={styles.sheetSub}>{deal.dealNumber} · balance {fmtKES(balance)}</Text>
              </View>

              <View style={styles.amountRow}>
                <TextField label="Amount" required prefix="KES" value={payAmount} onChangeText={t => setPayAmount(cleanDecimal(t))}
                  placeholder="0.00" keyboardType="decimal-pad" />
                <Button title="Full balance" variant="outline" style={{ marginTop: 23 }} onPress={() => setPayAmount(String(round2(balance)))} />
              </View>

              <View style={styles.group}>
                <FieldLabel label="Payment type" />
                <ChipRow items={PAYMENT_TYPES.map(t => ({ key: t, label: humanize(t) }))} value={payType} onChange={setPayType} />
              </View>

              <View style={styles.group}>
                <FieldLabel label="Payment method" />
                <ChipRow items={PAYMENT_METHODS.map(m => ({ key: m, label: PAYMENT_METHOD_LABEL[m] }))} value={payMethod} onChange={changeMethod} />
              </View>

              <View style={styles.group}>
                <FieldLabel label="Receiving cashbook" required={cashbooks.length > 0} />
                {cashbooksLoading ? <ActivityIndicator color={theme.color.primary} style={{ alignSelf: 'flex-start' }} />
                : cashbooks.length ? (
                  <ChipRow items={cashbooks.map(c => ({ key: c._id, label: c.name || c.code || 'Cashbook' }))} value={cashbookId} onChange={setCashbookId} />
                ) : (
                  <Pressable onPress={loadCashbooks} accessibilityRole="button">
                    <Notice tone="warning" text={cashbooksErr ? `${cashbooksErr} Tap to retry.` : 'No cashbook account found. The payment will post to the default sales account. Tap to reload.'} />
                  </Pressable>
                )}
              </View>

              <DateField label="Date received" value={payDate} onChange={setPayDate} required />
              <TextField label={refCfg.label} value={payRef} onChangeText={setPayRef} placeholder={refCfg.hint} autoCapitalize="characters" />
              <TextField label="Notes" value={payNotes} onChangeText={setPayNotes} placeholder="Optional" multiline />

              <View style={styles.sheetActions}>
                <Button title="Back" variant="outline" flex disabled={saving} onPress={() => setPayModal(false)} />
                <Button title="Save payment" icon="cash-outline" flex loading={saving} onPress={recordPayment} />
              </View>
            </ScrollView>
            <SheetFoot />
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Cancel deal sheet */}
      <Modal visible={cancelModal} transparent animationType="fade" onRequestClose={() => !cancelling && setCancelModal(false)} statusBarTranslucent>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable style={styles.backdrop} onPress={() => !cancelling && setCancelModal(false)} accessibilityLabel="Close" />
          <View style={[styles.sheet, styles.sheetBody]}>
            <View style={styles.grip} />
            <Text style={theme.type.title}>Cancel {T.saleDeal.toLowerCase()}?</Text>
            {deal.collectionMode === 'deposit_only' ? (
              <View style={styles.group}>
                <FieldLabel label="Deposit already paid" />
                <View style={styles.chipWrapTight}>
                  <Chip label="Void deposits" active={depositAction === 'void'} onPress={() => setDepositAction('void')} />
                  <Chip label="Forfeit as income" active={depositAction === 'forfeit'} onPress={() => setDepositAction('forfeit')} />
                </View>
              </View>
            ) : null}
            <TextField label="Reason (optional)" value={cancelReason} onChangeText={setCancelReason} placeholder="Type the reason" multiline />
            <View style={styles.sheetActions}>
              <Button title="Back" variant="outline" flex disabled={cancelling} onPress={() => setCancelModal(false)} />
              <Button title={`Cancel ${T.saleDeal.toLowerCase()}`} variant="danger" flex loading={cancelling} onPress={submitCancel} />
            </View>
            <SheetFoot />
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Void deposit confirmation */}
      <ReasonSheet
        visible={!!voidConfirmModal}
        title="Void this confirmation?"
        required
        confirmLabel={voiding ? 'Voiding…' : 'Void'}
        confirmVariant="danger"
        onCancel={() => { if (!voiding) setVoidConfirmModal(null); }}
        onConfirm={submitVoidConfirmation}
      />

      {/* Void payment sheet */}
      <Modal visible={!!voidPaymentModal} transparent animationType="fade" onRequestClose={() => !voidingPayment && setVoidPaymentModal(null)} statusBarTranslucent>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable style={styles.backdrop} onPress={() => !voidingPayment && setVoidPaymentModal(null)} accessibilityLabel="Close" />
          <View style={[styles.sheet, styles.sheetBody]}>
            <View style={styles.grip} />
            <Text style={theme.type.title}>Void this payment?</Text>
            {voidPaymentModal?.collectionMethod === 'advocate_trust' ? (
              <>
                <Text style={styles.sheetMsg}>This payment was collected into an advocate's trust account. Voiding it represents a real refund the advocate must have already made to the buyer.</Text>
                <TextField label="Refund reference" required value={voidRefundRef} onChangeText={setVoidRefundRef} placeholder="e.g. bank ref" />
                <Pressable style={styles.check} onPress={() => setVoidRefundConfirmed(v => !v)} accessibilityRole="checkbox" accessibilityState={{ checked: voidRefundConfirmed }}>
                  <Ionicons name={voidRefundConfirmed ? 'checkbox' : 'square-outline'} size={20} color={voidRefundConfirmed ? theme.color.primary : theme.color.textFaint} />
                  <Text style={styles.checkTxt}>I confirm the advocate has refunded the buyer</Text>
                </Pressable>
              </>
            ) : (
              <Text style={styles.sheetMsg}>This reverses its posting to the accounts.</Text>
            )}
            <View style={styles.sheetActions}>
              <Button title="Back" variant="outline" flex disabled={voidingPayment} onPress={() => setVoidPaymentModal(null)} />
              <Button title="Void payment" variant="danger" flex loading={voidingPayment} onPress={submitVoidPayment} />
            </View>
            <SheetFoot />
          </View>
        </KeyboardAvoidingView>
      </Modal>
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

function ChipRow({ items, value, onChange }: { items: { key: string; label: string }[]; value: string; onChange: (k: string) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.chipWrapTight}>
      {items.map(it => <Chip key={it.key} label={it.label} active={value === it.key} onPress={() => onChange(it.key)} />)}
    </ScrollView>
  );
}

const { color, space, radius } = theme;
const styles = StyleSheet.create({
  scroll: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  notes:  { fontSize: 13.5, lineHeight: 20, color: color.textSecondary, paddingVertical: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  empty:  { fontSize: 13, color: color.textMuted, paddingVertical: space.md },
  err:    { fontSize: 13, color: tones.danger.fg, paddingVertical: space.md, lineHeight: 18 },
  blocked:{ fontSize: 11.5, color: color.textMuted },
  strike: { textDecorationLine: 'line-through' },

  progressRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingTop: space.md, paddingBottom: 4 },
  bar:         { flex: 1, height: 6, backgroundColor: color.divider, borderRadius: 3, overflow: 'hidden' },
  barFill:     { height: '100%', backgroundColor: color.primary },
  progressTxt: { fontSize: 12, fontWeight: '700', color: color.textSecondary, fontVariant: ['tabular-nums'] },

  line:      { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 10 },
  lineTop:   { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  lineTitle: { fontSize: 13.5, fontWeight: '600', color: color.text },
  lineSub:   { fontSize: 12, color: color.textMuted, marginTop: 1 },
  lineAmt:   { fontSize: 13.5, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'] },
  linkTxt:   { color: color.primary, flex: 1 },
  dangerLink:{ fontSize: 12, fontWeight: '700', color: tones.danger.fg },
  docMain:   { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 34 },
  form:      { gap: space.md, paddingVertical: space.md },

  headLink:    { flexDirection: 'row', alignItems: 'center', gap: 3 },
  headLinkTxt: { fontSize: 12, fontWeight: '700', color: color.primary },

  tabBody:     { paddingHorizontal: space.lg },
  pay:         { paddingVertical: 10, gap: 8 },
  payTop:      { flexDirection: 'row', gap: space.sm },
  payActions:  { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  evidence:    { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingLeft: space.sm, borderLeftWidth: 2, borderLeftColor: color.border },
  evidenceTxt: { fontSize: 12, fontWeight: '600' },

  chipWrap:      { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingBottom: space.md },
  chipWrapTight: { flexDirection: 'row', gap: space.sm },
  chip:          { height: 34, justifyContent: 'center', paddingHorizontal: space.md, borderRadius: radius.sm, borderWidth: 1, borderColor: color.border, backgroundColor: color.surface },
  chipActive:    { backgroundColor: color.primary, borderColor: color.primary },
  chipTxt:       { fontSize: 12.5, fontWeight: '600', color: color.textSecondary },
  chipTxtActive: { color: color.textInverse, fontWeight: '700' },

  backdrop:     { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)' },
  sheet:        { backgroundColor: color.surface, borderTopLeftRadius: radius.lg + 4, borderTopRightRadius: radius.lg + 4 },
  sheetBody:    { padding: space.lg, paddingBottom: space.xxl + 8, gap: space.md },
  grip:         { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: color.border, marginTop: space.sm },
  sheetSub:     { fontSize: 13, color: color.textMuted, marginTop: 2 },
  sheetMsg:     { fontSize: 13, lineHeight: 19, color: color.textMuted },
  sheetActions: { flexDirection: 'row', gap: space.sm, marginTop: space.xs },
  group:        { gap: 6 },
  amountRow:    { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  check:        { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 36 },
  checkTxt:     { flex: 1, fontSize: 13, color: color.textSecondary },
});

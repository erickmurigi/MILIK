import { useEffect, useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput,
  ActivityIndicator, Alert, Modal,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import ListErrorState from '../../../../components/ui/ListErrorState';
import { apiError, fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { REQUISITION_PRIORITY_OPTIONS, REQUISITION_STATUS_CFG } from '../../../../constants/accounting';

const AC = '#064E3B';

type Person = { surname?: string; otherNames?: string; firstName?: string; lastName?: string; username?: string; email?: string };
const personName = (p?: Person | null) => {
  if (!p) return '';
  const fromSurname = [p.otherNames, p.surname].filter(Boolean).join(' ');
  if (fromSurname) return fromSurname;
  const fromFirst = [p.firstName, p.lastName].filter(Boolean).join(' ');
  return fromFirst || p.username || p.email || '';
};

const PRIORITY_COLOR = Object.fromEntries(REQUISITION_PRIORITY_OPTIONS.map(p => [p.key, p.color]));

type Requisition = {
  _id:               string;
  requisitionNo?:    string;
  title:             string;
  description?:      string;
  amount:            number;
  requestDate?:      string;
  createdAt:         string;
  status:            string;
  priority?:         string;
  category?:         string;
  property?:         { propertyName?: string; name?: string } | null;
  serviceProvider?:  { name?: string } | null;
  requestedBy?:      Person | null;
  approvedBy?:       Person | null;
  rejectedBy?:       Person | null;
  rejectionReason?:  string;
  linkedVoucher?:    { _id: string; voucherNo?: string; status?: string } | null;
};

export default function RequisitionDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();

  const [req,     setReq]     = useState<Requisition | null>(null);
  const [loading, setLoading] = useState(true);
  const [acting,  setActing]  = useState(false);
  const [error,   setError]   = useState<string | null>(null);

  const [reasonModal, setReasonModal] = useState<{ status: string; label: string } | null>(null);
  const [reasonText,  setReasonText]  = useState('');

  const load = useCallback(async () => {
    try {
      const { data } = await api.get(`/expense-requisitions/${id}`);
      setReq(data?.data ?? data);
      setError(null);
    } catch (err) {
      setError(apiError(err, 'Could not load this requisition.'));
    }
    finally { setLoading(false); }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const applyStatus = async (status: string, body: Record<string, unknown> = {}) => {
    setActing(true);
    try {
      await api.put(`/expense-requisitions/${id}/status`, { status, ...body });
      await load();
    } catch (err: unknown) {
      Alert.alert('Error', apiError(err, 'Failed to update requisition.'));
    } finally { setActing(false); }
  };

  const confirmSimple = (status: string, label: string) => {
    Alert.alert(label, `${label} this requisition?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: label, onPress: () => applyStatus(status) },
    ]);
  };

  const openReasonModal = (status: string, label: string) => {
    setReasonText('');
    setReasonModal({ status, label });
  };

  const submitReason = async () => {
    if (reasonModal?.status === 'rejected' && !reasonText.trim()) {
      Alert.alert('Required', 'Enter a reason for rejecting this requisition.');
      return;
    }
    const status = reasonModal!.status;
    setReasonModal(null);
    await applyStatus(status, { reason: reasonText.trim() || undefined });
  };

  const createVoucher = () => {
    if (!req) return;
    router.push({
      pathname: '/accounting/vouchers/new',
      params: {
        sourceRequisition: req._id,
        title: req.title,
        amount: String(req.amount),
        property: (req.property as any)?._id ?? undefined,
        serviceProvider: (req.serviceProvider as any)?._id ?? undefined,
      },
    } as any);
  };

  if (loading) return <MilikLoader fullscreen />;
  if (!req) return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ListErrorState message={error ?? 'Requisition not found'} onRetry={load} />
    </SafeAreaView>
  );

  const sc  = REQUISITION_STATUS_CFG[req.status] ?? REQUISITION_STATUS_CFG.draft;
  const pri = req.priority ? PRIORITY_COLOR[req.priority] : undefined;
  const propertyName = req.property?.propertyName ?? req.property?.name;

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>

        {/* Hero */}
        <View style={styles.hero}>
          <View style={styles.heroTop}>
            <View style={{ flex: 1 }}>
              {req.requisitionNo ? <Text style={styles.heroNum}>{req.requisitionNo}</Text> : null}
              <Text style={styles.heroTitle}>{req.title}</Text>
              {propertyName ? <Text style={styles.heroSub}>{propertyName}</Text> : null}
            </View>
            <View style={{ alignItems: 'flex-end', gap: 6 }}>
              <View style={[styles.badge, { backgroundColor: sc.color + '25' }]}>
                <Text style={[styles.badgeTxt, { color: sc.color }]}>{sc.label}</Text>
              </View>
              {pri && req.priority && (
                <View style={[styles.priBadge, { borderColor: pri }]}>
                  <Text style={[styles.priTxt, { color: pri }]}>{req.priority.toUpperCase()}</Text>
                </View>
              )}
            </View>
          </View>

          <Text style={styles.heroAmount}>{fmtKES(req.amount)}</Text>

          <View style={styles.heroMeta}>
            <View style={styles.heroMetaItem}>
              <Ionicons name="calendar-outline" size={13} color="rgba(255,255,255,0.6)" />
              <Text style={styles.heroMetaTxt}>{fmtDate(req.requestDate ?? req.createdAt)}</Text>
            </View>
            {personName(req.requestedBy) ? (
              <View style={styles.heroMetaItem}>
                <Ionicons name="person-outline" size={13} color="rgba(255,255,255,0.6)" />
                <Text style={styles.heroMetaTxt}>{personName(req.requestedBy)}</Text>
              </View>
            ) : null}
            {req.serviceProvider?.name ? (
              <View style={styles.heroMetaItem}>
                <Ionicons name="business-outline" size={13} color="rgba(255,255,255,0.6)" />
                <Text style={styles.heroMetaTxt}>{req.serviceProvider.name}</Text>
              </View>
            ) : null}
          </View>
        </View>

        {req.description ? (
          <View style={styles.card}>
            <Text style={styles.sectionLabel}>DESCRIPTION</Text>
            <Text style={styles.noteTxt}>{req.description}</Text>
          </View>
        ) : null}

        {req.status === 'rejected' && req.rejectionReason ? (
          <View style={styles.card}>
            <Text style={styles.sectionLabel}>REJECTION REASON</Text>
            <Text style={styles.noteTxt}>{req.rejectionReason}</Text>
          </View>
        ) : null}

        {req.linkedVoucher ? (
          <TouchableOpacity style={styles.card} onPress={() => router.push(`/accounting/vouchers/${req.linkedVoucher!._id}` as any)}>
            <Text style={styles.sectionLabel}>LINKED VOUCHER</Text>
            <View style={styles.auditRow}>
              <Ionicons name="receipt-outline" size={14} color={AC} />
              <Text style={styles.auditValue}>{req.linkedVoucher.voucherNo ?? 'View voucher'}</Text>
              <Ionicons name="chevron-forward" size={14} color="#94A3B8" style={{ marginLeft: 'auto' }} />
            </View>
          </TouchableOpacity>
        ) : null}

        {/* Audit */}
        <View style={styles.card}>
          <Text style={styles.sectionLabel}>AUDIT</Text>
          {personName(req.requestedBy) ? (
            <View style={styles.auditRow}>
              <Ionicons name="person-add-outline" size={14} color="#94A3B8" />
              <Text style={styles.auditLabel}>Requested by</Text>
              <Text style={styles.auditValue}>{personName(req.requestedBy)}</Text>
            </View>
          ) : null}
          {personName(req.approvedBy) ? (
            <View style={styles.auditRow}>
              <Ionicons name="checkmark-circle-outline" size={14} color="#065F46" />
              <Text style={styles.auditLabel}>Approved by</Text>
              <Text style={styles.auditValue}>{personName(req.approvedBy)}</Text>
            </View>
          ) : null}
          <View style={styles.auditRow}>
            <Ionicons name="time-outline" size={14} color="#94A3B8" />
            <Text style={styles.auditLabel}>Created</Text>
            <Text style={styles.auditValue}>{fmtDate(req.createdAt)}</Text>
          </View>
        </View>

      </ScrollView>

      {/* Action bar */}
      {acting ? (
        <View style={styles.actionsWrap}>
          <ActivityIndicator color={AC} />
        </View>
      ) : (
        <ActionBar
          status={req.status}
          onSubmit={() => confirmSimple('submitted', 'Submit for Review')}
          onApprove={() => confirmSimple('approved', 'Approve')}
          onReject={() => openReasonModal('rejected', 'Reject')}
          onCreateVoucher={createVoucher}
          onCancel={() => openReasonModal('cancelled', 'Cancel')}
        />
      )}

      {/* Reason modal (required for Reject, optional for Cancel) */}
      <Modal visible={!!reasonModal} transparent animationType="fade" onRequestClose={() => setReasonModal(null)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{reasonModal?.label}</Text>
            <TextInput
              style={styles.modalInput}
              placeholder={reasonModal?.status === 'rejected' ? 'Reason (required)' : 'Reason (optional)'}
              placeholderTextColor="#94A3B8"
              value={reasonText}
              onChangeText={setReasonText}
              multiline numberOfLines={3} textAlignVertical="top"
              autoFocus
            />
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.modalCancelBtn} onPress={() => setReasonModal(null)}>
                <Text style={styles.modalCancelTxt}>Back</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.modalSaveBtn} onPress={submitReason}>
                <Text style={styles.modalSaveTxt}>{reasonModal?.label}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function ActionBar({ status, onSubmit, onApprove, onReject, onCreateVoucher, onCancel }: {
  status: string; onSubmit: () => void; onApprove: () => void; onReject: () => void; onCreateVoucher: () => void; onCancel: () => void;
}) {
  if (status === 'draft') {
    return (
      <View style={styles.actionsWrap}>
        <TouchableOpacity style={[styles.actionBtn, { backgroundColor: '#1D4ED8' }]} onPress={onSubmit}>
          <Ionicons name="send-outline" size={16} color="#fff" />
          <Text style={styles.actionBtnTxt}>Submit for Review</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.cancelLinkBtn} onPress={onCancel}>
          <Text style={styles.cancelLinkTxt}>Cancel</Text>
        </TouchableOpacity>
      </View>
    );
  }
  if (status === 'submitted') {
    return (
      <View style={{ gap: 0 }}>
        <View style={styles.actionsWrap}>
          <TouchableOpacity style={[styles.actionBtn, { backgroundColor: '#DC2626', flex: 0.6 }]} onPress={onReject}>
            <Ionicons name="close-outline" size={16} color="#fff" />
            <Text style={styles.actionBtnTxt}>Reject</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.actionBtn, { backgroundColor: AC }]} onPress={onApprove}>
            <Ionicons name="checkmark-outline" size={16} color="#fff" />
            <Text style={styles.actionBtnTxt}>Approve</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }
  if (status === 'approved') {
    return (
      <View style={styles.actionsWrap}>
        <TouchableOpacity style={[styles.actionBtn, { backgroundColor: AC }]} onPress={onCreateVoucher}>
          <Ionicons name="receipt-outline" size={16} color="#fff" />
          <Text style={styles.actionBtnTxt}>Create Voucher</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.cancelLinkBtn} onPress={onCancel}>
          <Text style={styles.cancelLinkTxt}>Cancel</Text>
        </TouchableOpacity>
      </View>
    );
  }
  return null;
}

const styles = StyleSheet.create({
  safe:   { flex: 1, backgroundColor: '#F0FDF4' },
  scroll: { padding: 16, gap: 14, paddingBottom: 16 },

  hero: {
    backgroundColor: AC, borderRadius: 18, padding: 20, gap: 6,
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2, shadowRadius: 8, elevation: 6,
  },
  heroTop:     { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  heroNum:     { fontSize: 10, fontWeight: '800', color: 'rgba(255,255,255,0.5)', letterSpacing: 0.8, marginBottom: 2 },
  heroTitle:   { fontSize: 19, fontWeight: '900', color: '#fff' },
  heroSub:     { fontSize: 12, color: 'rgba(255,255,255,0.55)', marginTop: 2 },
  heroAmount:  { fontSize: 32, fontWeight: '900', color: '#fff', letterSpacing: -0.5, marginTop: 4 },
  heroMeta:    { flexDirection: 'row', gap: 14, flexWrap: 'wrap', marginTop: 6 },
  heroMetaItem:{ flexDirection: 'row', alignItems: 'center', gap: 5 },
  heroMetaTxt: { fontSize: 12, color: 'rgba(255,255,255,0.65)', fontWeight: '500' },

  badge:   { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  badgeTxt:{ fontSize: 11, fontWeight: '800' },
  priBadge:{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, borderWidth: 1 },
  priTxt:  { fontSize: 9, fontWeight: '800', letterSpacing: 0.5 },

  card: {
    backgroundColor: '#fff', borderRadius: 16, borderWidth: 1,
    borderColor: '#E2E8F0', padding: 16, gap: 12,
  },
  sectionLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1.2, color: '#94A3B8' },
  noteTxt:    { fontSize: 14, color: '#475569', lineHeight: 22 },

  auditRow:   { flexDirection: 'row', alignItems: 'center', gap: 8 },
  auditLabel: { fontSize: 12, color: '#94A3B8', flex: 1 },
  auditValue: { fontSize: 13, fontWeight: '600', color: '#0F172A' },

  actionsWrap: {
    borderTopWidth: 1, borderTopColor: '#E2E8F0',
    backgroundColor: '#fff', padding: 16,
    flexDirection: 'row', gap: 10, alignItems: 'center',
  },
  actionBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'center', gap: 7,
    borderRadius: 14, paddingVertical: 14,
  },
  actionBtnTxt: { fontSize: 15, fontWeight: '800', color: '#fff' },
  cancelLinkBtn: { paddingHorizontal: 12, paddingVertical: 14 },
  cancelLinkTxt: { fontSize: 13, fontWeight: '700', color: '#94A3B8' },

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
  modalSaveBtn:   { backgroundColor: AC, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 10 },
  modalSaveTxt:   { fontSize: 13, fontWeight: '700', color: '#fff' },
});

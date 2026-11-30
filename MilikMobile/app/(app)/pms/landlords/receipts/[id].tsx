import { useCallback, useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  ActivityIndicator, Alert, Modal, TextInput,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter, useFocusEffect, Stack } from 'expo-router';
import api from '../../../../../services/api';
import MilikLoader from '../../../../../components/ui/MilikLoader';
import { apiError, fmtDate, fmtDateTime, fmtKES } from '../../../../../utils/pmsFormat';
import { RECEIPT_STATUS_CFG, RECEIPT_CATEGORY_OPTIONS, RECEIPT_PAYMENT_METHOD_OPTIONS } from '../../../../../constants/landlordReceipt';

const AC = '#064E3B';
const CATEGORY_LABEL = Object.fromEntries(RECEIPT_CATEGORY_OPTIONS.map(c => [c.key, c.label]));
const METHOD_LABEL   = Object.fromEntries(RECEIPT_PAYMENT_METHOD_OPTIONS.map(m => [m.key, m.label]));

type Person = { surname?: string; otherNames?: string } | null;

type LandlordReceipt = {
  _id:              string;
  receiptNumber:    string;
  receiptDate:      string;
  amount:           number;
  category:         string;
  paymentMethod:    string;
  cashbook:         string;
  referenceNumber:  string;
  narration?:       string;
  status:           string;
  createdAt:        string;
  postedAt?:        string;
  reversedAt?:      string;
  reversalReason?:  string;
  landlord?:        { landlordName?: string; landlordCode?: string } | null;
  property?:        { propertyName?: string; propertyCode?: string } | null;
  createdBy?:       Person;
  postedBy?:        Person;
  reversedBy?:      Person;
};

const personName = (p?: Person) => (p ? [p.otherNames, p.surname].filter(Boolean).join(' ') : '');

export default function LandlordReceiptDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();

  const [receipt,  setReceipt]  = useState<LandlordReceipt | null>(null);
  const [loading,  setLoading]  = useState(true);
  const [acting,   setActing]   = useState(false);
  const [reasonModal, setReasonModal] = useState(false);
  const [reasonText,  setReasonText]  = useState('');

  const load = useCallback(async () => {
    try {
      const { data } = await api.get(`/landlord-receipts/${id}`);
      setReceipt(data?.data ?? data);
    } catch (err) {
      Alert.alert('Error', apiError(err, 'Could not load this receipt.'));
      router.back();
    } finally { setLoading(false); }
  }, [id]);

  useEffect(() => { load(); }, [load]);
  // Returning here from the Edit screen (pushed on top, not a fresh mount) needs its own refresh.
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const doDelete = () => {
    Alert.alert('Delete receipt?', 'This draft landlord receipt will be permanently removed.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => {
          setActing(true);
          try {
            await api.delete(`/landlord-receipts/${id}`);
            router.back();
          } catch (err) {
            Alert.alert('Error', apiError(err, 'Failed to delete receipt.'));
          } finally { setActing(false); }
        },
      },
    ]);
  };

  const doPost = () => {
    Alert.alert('Post receipt?', 'This posts the receipt to the ledger and cannot be undone except by reversal.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Post',
        onPress: async () => {
          setActing(true);
          try {
            await api.put(`/landlord-receipts/post/${id}`);
            await load();
          } catch (err) {
            Alert.alert('Error', apiError(err, 'Failed to post receipt.'));
          } finally { setActing(false); }
        },
      },
    ]);
  };

  const submitReversal = async () => {
    setReasonModal(false);
    setActing(true);
    try {
      await api.put(`/landlord-receipts/reverse/${id}`, { reason: reasonText.trim() || undefined });
      setReasonText('');
      await load();
    } catch (err) {
      Alert.alert('Error', apiError(err, 'Failed to reverse receipt.'));
    } finally { setActing(false); }
  };

  if (loading) return <MilikLoader fullscreen />;
  if (!receipt) return null;

  const sc = RECEIPT_STATUS_CFG[receipt.status] ?? RECEIPT_STATUS_CFG.draft;

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <Stack.Screen options={{ title: receipt.receiptNumber || 'Landlord Receipt' }} />
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>

        <View style={styles.hero}>
          <View style={styles.heroTop}>
            <View style={{ flex: 1 }}>
              <Text style={styles.heroNum}>{receipt.receiptNumber}</Text>
              <Text style={styles.heroLandlord}>{receipt.landlord?.landlordName ?? 'Unknown landlord'}</Text>
              {receipt.property?.propertyName ? (
                <Text style={styles.heroProperty}>{receipt.property.propertyName}</Text>
              ) : null}
            </View>
            <View style={[styles.badge, { backgroundColor: sc.color + '25' }]}>
              <Text style={[styles.badgeTxt, { color: sc.color }]}>{sc.label}</Text>
            </View>
          </View>
          <Text style={styles.heroAmount}>{fmtKES(receipt.amount)}</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionLabel}>DETAILS</Text>
          <Row label="Category" value={CATEGORY_LABEL[receipt.category] ?? receipt.category} />
          <Row label="Payment Method" value={METHOD_LABEL[receipt.paymentMethod] ?? receipt.paymentMethod} />
          <Row label="Cashbook" value={receipt.cashbook} />
          <Row label="Reference No." value={receipt.referenceNumber} />
          <Row label="Receipt Date" value={fmtDate(receipt.receiptDate)} />
          {receipt.narration ? <Row label="Narration" value={receipt.narration} /> : null}
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionLabel}>AUDIT</Text>
          {personName(receipt.createdBy) ? (
            <View style={styles.auditRow}>
              <Ionicons name="create-outline" size={14} color="#94A3B8" />
              <Text style={styles.auditLabel}>Created by</Text>
              <Text style={styles.auditValue}>{personName(receipt.createdBy)}</Text>
            </View>
          ) : null}
          {personName(receipt.postedBy) ? (
            <View style={styles.auditRow}>
              <Ionicons name="checkmark-circle-outline" size={14} color="#065F46" />
              <Text style={styles.auditLabel}>Posted by</Text>
              <Text style={styles.auditValue}>{personName(receipt.postedBy)}{receipt.postedAt ? ` · ${fmtDateTime(receipt.postedAt)}` : ''}</Text>
            </View>
          ) : null}
          {receipt.status === 'reversed' ? (
            <>
              {personName(receipt.reversedBy) ? (
                <View style={styles.auditRow}>
                  <Ionicons name="refresh-outline" size={14} color="#DC2626" />
                  <Text style={styles.auditLabel}>Reversed by</Text>
                  <Text style={styles.auditValue}>{personName(receipt.reversedBy)}{receipt.reversedAt ? ` · ${fmtDateTime(receipt.reversedAt)}` : ''}</Text>
                </View>
              ) : null}
              {receipt.reversalReason ? (
                <View style={styles.reasonNote}>
                  <Text style={styles.reasonNoteText}>{receipt.reversalReason}</Text>
                </View>
              ) : null}
            </>
          ) : null}
          <View style={styles.auditRow}>
            <Ionicons name="time-outline" size={14} color="#94A3B8" />
            <Text style={styles.auditLabel}>Created</Text>
            <Text style={styles.auditValue}>{fmtDateTime(receipt.createdAt)}</Text>
          </View>
        </View>

      </ScrollView>

      {acting ? (
        <View style={styles.actionsWrap}><ActivityIndicator color={AC} /></View>
      ) : (
        <ActionBar
          status={receipt.status}
          onEdit={() => router.push(`/pms/landlords/receipts/new?edit=${id}` as any)}
          onPost={doPost}
          onDelete={doDelete}
          onReverse={() => setReasonModal(true)}
        />
      )}

      <Modal visible={reasonModal} transparent animationType="fade" onRequestClose={() => setReasonModal(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Reverse Receipt</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="Reason (optional)"
              placeholderTextColor="#94A3B8"
              value={reasonText}
              onChangeText={setReasonText}
              multiline numberOfLines={3} textAlignVertical="top"
              autoFocus
            />
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.modalCancelBtn} onPress={() => setReasonModal(false)}>
                <Text style={styles.modalCancelTxt}>Back</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.modalSaveBtn} onPress={submitReversal}>
                <Text style={styles.modalSaveTxt}>Reverse</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}

function ActionBar({ status, onEdit, onPost, onDelete, onReverse }: {
  status: string; onEdit: () => void; onPost: () => void; onDelete: () => void; onReverse: () => void;
}) {
  if (status === 'draft') {
    return (
      <View style={styles.actionsWrap}>
        <TouchableOpacity style={[styles.actionBtn, styles.actionBtnGhost]} onPress={onDelete}>
          <Ionicons name="trash-outline" size={16} color="#DC2626" />
          <Text style={[styles.actionBtnTxt, { color: '#DC2626' }]}>Delete</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.actionBtn, styles.actionBtnOutline]} onPress={onEdit}>
          <Ionicons name="create-outline" size={16} color={AC} />
          <Text style={[styles.actionBtnTxt, { color: AC }]}>Edit</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.actionBtn, { backgroundColor: AC }]} onPress={onPost}>
          <Ionicons name="checkmark-done-outline" size={16} color="#fff" />
          <Text style={styles.actionBtnTxt}>Post</Text>
        </TouchableOpacity>
      </View>
    );
  }
  if (status === 'posted') {
    return (
      <View style={styles.actionsWrap}>
        <TouchableOpacity style={[styles.actionBtn, { backgroundColor: '#DC2626' }]} onPress={onReverse}>
          <Ionicons name="refresh-outline" size={16} color="#fff" />
          <Text style={styles.actionBtnTxt}>Reverse</Text>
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
  heroTop:      { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  heroNum:      { fontSize: 10, fontWeight: '800', color: 'rgba(255,255,255,0.5)', letterSpacing: 0.8, marginBottom: 2 },
  heroLandlord: { fontSize: 20, fontWeight: '900', color: '#fff' },
  heroProperty: { fontSize: 13, color: 'rgba(255,255,255,0.65)', marginTop: 2 },
  heroAmount:   { fontSize: 32, fontWeight: '900', color: '#fff', letterSpacing: -0.5, marginTop: 4 },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  badgeTxt: { fontSize: 11, fontWeight: '800' },

  card: {
    backgroundColor: '#fff', borderRadius: 16, borderWidth: 1,
    borderColor: '#E2E8F0', padding: 16, gap: 10,
  },
  sectionLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1.2, color: '#94A3B8' },

  row:      { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingVertical: 6 },
  rowLabel: { fontSize: 13, color: '#475569' },
  rowValue: { fontSize: 13, fontWeight: '700', color: '#0F172A', flexShrink: 1, textAlign: 'right' },

  auditRow:   { flexDirection: 'row', alignItems: 'center', gap: 8 },
  auditLabel: { fontSize: 12, color: '#94A3B8', flex: 1 },
  auditValue: { fontSize: 13, fontWeight: '600', color: '#0F172A' },

  reasonNote: { backgroundColor: '#FEF2F2', borderRadius: 8, padding: 10 },
  reasonNoteText: { fontSize: 12, color: '#DC2626', fontWeight: '600' },

  actionsWrap: {
    borderTopWidth: 1, borderTopColor: '#E2E8F0',
    backgroundColor: '#fff', padding: 16,
    flexDirection: 'row', gap: 10,
  },
  actionBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'center', gap: 7,
    borderRadius: 14, paddingVertical: 14,
  },
  actionBtnGhost:   { backgroundColor: '#FEF2F2' },
  actionBtnOutline: { backgroundColor: '#fff', borderWidth: 1.5, borderColor: AC },
  actionBtnTxt: { fontSize: 15, fontWeight: '800', color: '#fff' },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  modalCard:    { backgroundColor: '#fff', borderRadius: 16, padding: 20, gap: 14, width: '100%' },
  modalTitle:   { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  modalInput: {
    backgroundColor: '#F8FAFC', borderRadius: 10, borderWidth: 1.5, borderColor: '#E2E8F0',
    paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: '#0F172A', minHeight: 72,
  },
  modalActions:   { flexDirection: 'row', gap: 10, justifyContent: 'flex-end' },
  modalCancelBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10 },
  modalCancelTxt: { fontSize: 13, fontWeight: '700', color: '#94A3B8' },
  modalSaveBtn:   { backgroundColor: AC, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 10 },
  modalSaveTxt:   { fontSize: 13, fontWeight: '700', color: '#fff' },
});

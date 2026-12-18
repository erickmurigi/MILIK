import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, ScrollView } from 'react-native';
import { useLocalSearchParams, useRouter, useFocusEffect, Stack } from 'expo-router';
import api from '../../../../../services/api';
import MilikLoader from '../../../../../components/ui/MilikLoader';
import { apiError, fmtDate, fmtDateTime, fmtKES } from '../../../../../utils/pmsFormat';
import {
  Screen, SummaryHeader, Section, KeyValue, ActionBar, Button, Notice, ReasonSheet, theme,
} from '../../../../../components/milik';
import { RECEIPT_STATUS_CFG, RECEIPT_CATEGORY_OPTIONS, RECEIPT_PAYMENT_METHOD_OPTIONS } from '../../../../../constants/landlordReceipt';
import { milikAlert } from '../../../../../components/milik/dialog';
import { useTerms } from '../../../../../utils/terms';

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
  const T = useTerms();
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();

  const [receipt,  setReceipt]  = useState<LandlordReceipt | null>(null);
  const [loading,  setLoading]  = useState(true);
  const [acting,   setActing]   = useState(false);
  const [reasonModal, setReasonModal] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get(`/landlord-receipts/${id}`);
      setReceipt(data?.data ?? data);
    } catch (err) {
      milikAlert('Not loaded', apiError(err, 'Could not load this receipt.'));
      router.back();
    } finally { setLoading(false); }
  }, [id]);

  useEffect(() => { load(); }, [load]);
  // Returning here from the Edit screen (pushed on top, not a fresh mount) needs its own refresh.
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const doDelete = () => {
    milikAlert('Delete receipt?', 'This draft landlord receipt will be permanently removed.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => {
          setActing(true);
          try {
            await api.delete(`/landlord-receipts/${id}`);
            router.back();
          } catch (err) {
            milikAlert('Not done', apiError(err, 'Failed to delete receipt.'));
          } finally { setActing(false); }
        },
      },
    ]);
  };

  const doPost = () => {
    milikAlert('Post receipt?', 'This posts the receipt to the ledger and cannot be undone except by reversal.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Post',
        onPress: async () => {
          setActing(true);
          try {
            await api.put(`/landlord-receipts/post/${id}`);
            await load();
          } catch (err) {
            milikAlert('Not done', apiError(err, 'Failed to post receipt.'));
          } finally { setActing(false); }
        },
      },
    ]);
  };

  const submitReversal = async (reason: string) => {
    setReasonModal(false);
    setActing(true);
    try {
      await api.put(`/landlord-receipts/reverse/${id}`, { reason: reason.trim() || undefined });
      await load();
    } catch (err) {
      milikAlert('Not done', apiError(err, 'Failed to reverse receipt.'));
    } finally { setActing(false); }
  };

  if (loading) return <MilikLoader fullscreen />;
  if (!receipt) return null;

  const sc = RECEIPT_STATUS_CFG[receipt.status] ?? RECEIPT_STATUS_CFG.draft;
  const stamp = (p?: Person, at?: string) => (personName(p) ? `${personName(p)}${at ? ` · ${fmtDateTime(at)}` : ''}` : '');

  return (
    <Screen>
      <Stack.Screen options={{ title: receipt.receiptNumber || `${T.landlord} ${T.receipt}` }} />
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <SummaryHeader
          overline={receipt.receiptNumber}
          title={receipt.landlord?.landlordName ?? 'Unknown landlord'}
          subtitle={receipt.property?.propertyName}
          status={sc.label}
          statusTone={sc.tone}
          amount={fmtKES(receipt.amount)}
          meta={[
            { icon: 'calendar-outline', text: fmtDate(receipt.receiptDate) },
            { icon: 'pricetag-outline', text: CATEGORY_LABEL[receipt.category] ?? receipt.category },
          ]}
        />

        {receipt.status === 'reversed' && receipt.reversalReason ? (
          <Notice tone="danger" text={`Reversed: ${receipt.reversalReason}`} />
        ) : null}

        <Section title="Details">
          <KeyValue label="Category" value={CATEGORY_LABEL[receipt.category] ?? receipt.category} />
          <KeyValue label="Payment method" value={METHOD_LABEL[receipt.paymentMethod] ?? receipt.paymentMethod} />
          <KeyValue label="Cashbook" value={receipt.cashbook} />
          <KeyValue label="Reference no." value={receipt.referenceNumber} />
          <KeyValue label={`${T.receipt} date`} value={fmtDate(receipt.receiptDate)} last={!receipt.narration} />
          {receipt.narration ? <KeyValue label="Narration" value={receipt.narration} last /> : null}
        </Section>

        <Section title="History">
          <KeyValue label="Created by" value={personName(receipt.createdBy)} />
          <KeyValue label="Posted by" value={stamp(receipt.postedBy, receipt.postedAt)} />
          {receipt.status === 'reversed' ? (
            <KeyValue label="Reversed by" value={stamp(receipt.reversedBy, receipt.reversedAt)} tone="danger" />
          ) : null}
          <KeyValue label="Created" value={fmtDateTime(receipt.createdAt)} last />
        </Section>
      </ScrollView>

      {receipt.status === 'draft' ? (
        <ActionBar>
          <Button title="Delete" icon="trash-outline" variant="danger" flex disabled={acting} onPress={doDelete} />
          <Button title="Edit" icon="create-outline" variant="outline" flex disabled={acting} onPress={() => router.push(`/pms/landlords/receipts/new?edit=${id}` as any)} />
          <Button title="Post" icon="checkmark-done-outline" flex loading={acting} onPress={doPost} />
        </ActionBar>
      ) : receipt.status === 'posted' ? (
        <ActionBar>
          <Button title="Reverse" icon="arrow-undo-outline" variant="danger" flex loading={acting} onPress={() => setReasonModal(true)} />
        </ActionBar>
      ) : null}

      <ReasonSheet
        visible={reasonModal}
        title="Reverse receipt"
        message={`${receipt.receiptNumber} · ${fmtKES(receipt.amount)}`}
        confirmLabel="Reverse"
        confirmVariant="danger"
        onCancel={() => setReasonModal(false)}
        onConfirm={submitReversal}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: theme.space.lg, gap: theme.space.md, paddingBottom: theme.space.xxl },
});

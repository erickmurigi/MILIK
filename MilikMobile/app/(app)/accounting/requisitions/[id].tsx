import { useEffect, useState, useCallback } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SummaryHeader, Section, KeyValue, ActionBar, Button, ErrorState, Notice, StatusPill, ReasonSheet, theme,
} from '../../../../components/milik';
import { useApprovals } from '../../../../hooks/useApprovals';
import { apiError, fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { REQUISITION_PRIORITY_OPTIONS, REQUISITION_STATUS_CFG } from '../../../../constants/accounting';
import { milikAlert } from '../../../../components/milik/dialog';

type Person = { _id?: string; surname?: string; otherNames?: string; firstName?: string; lastName?: string; username?: string; email?: string };
const personName = (p?: Person | null) => {
  if (!p) return '';
  return [p.otherNames, p.surname].filter(Boolean).join(' ')
    || [p.firstName, p.lastName].filter(Boolean).join(' ')
    || p.username || p.email || '';
};

const PRIORITY = Object.fromEntries(REQUISITION_PRIORITY_OPTIONS.map(p => [p.key, p]));

type Requisition = {
  _id: string;
  requisitionNo?: string;
  title: string;
  description?: string;
  amount: number;
  requestDate?: string;
  createdAt: string;
  status: string;
  priority?: string;
  category?: string;
  property?: { _id?: string; propertyName?: string; name?: string } | null;
  serviceProvider?: { _id?: string; name?: string } | null;
  requestedBy?: Person | null;
  submittedBy?: Person | null;
  approvedBy?: Person | null;
  rejectedBy?: Person | null;
  rejectionReason?: string;
  linkedVoucher?: { _id: string; voucherNo?: string; status?: string } | null;
};

type ReasonAction = { status: 'rejected' | 'cancelled'; label: string };

export default function RequisitionDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { can, selfBlock } = useApprovals();

  const [req, setReq] = useState<Requisition | null>(null);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState<ReasonAction | null>(null);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get(`/expense-requisitions/${id}`);
      setReq(data?.data ?? data);
      setError(null);
    } catch (err) {
      setError(apiError(err, 'Could not load this requisition.'));
    } finally { setLoading(false); }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const applyStatus = async (status: string, body: Record<string, unknown> = {}) => {
    setActing(status);
    try {
      await api.put(`/expense-requisitions/${id}/status`, { status, ...body });
      await load();
    } catch (err: unknown) {
      milikAlert('Not done', apiError(err, 'Could not update this requisition.'));
    } finally { setActing(null); }
  };

  const confirm = (status: string, label: string, message: string) =>
    milikAlert(label, message, [
      { text: 'Cancel', style: 'cancel' },
      { text: label, onPress: () => applyStatus(status) },
    ]);

  const createVoucher = () => {
    if (!req) return;
    router.push({
      pathname: '/accounting/vouchers/new',
      params: {
        sourceRequisition: req._id,
        title: req.title,
        amount: String(req.amount),
        property: req.property?._id ?? undefined,
        serviceProvider: req.serviceProvider?._id ?? undefined,
      },
    } as any);
  };

  if (loading) return <MilikLoader fullscreen />;
  if (!req) return <Screen><ErrorState message={error ?? 'Requisition not found'} onRetry={load} /></Screen>;

  const sc = REQUISITION_STATUS_CFG[req.status] ?? REQUISITION_STATUS_CFG.draft;
  const pri = req.priority ? PRIORITY[req.priority] : undefined;
  const propertyName = req.property?.propertyName ?? req.property?.name;

  // Rights as the server checks them: submit = create, approve/reject = approve, cancel = update.
  const canSubmit = can('expenses', 'create', 'accounts');
  const canApprove = can('expenses', 'approve', 'accounts');
  const canUpdate = can('expenses', 'update', 'accounts');
  const canVoucher = can('paymentVouchers', 'process', 'accounts');
  const maker = selfBlock([req.requestedBy, req.submittedBy], 'expense requisition');

  let note = '';
  let actions: React.ReactNode = null;
  if (req.status === 'draft') {
    actions = (
      <>
        {canUpdate ? <Button title="Cancel" variant="outline" flex onPress={() => setReason({ status: 'cancelled', label: 'Cancel requisition' })} /> : null}
        {canSubmit ? <Button title="Submit for approval" icon="send-outline" flex loading={acting === 'submitted'} onPress={() => confirm('submitted', 'Submit', 'Send this requisition for approval?')} /> : null}
      </>
    );
  } else if (req.status === 'submitted') {
    note = !canApprove ? 'Waiting for approval.' : maker;
    actions = canApprove ? (
      <>
        <Button title="Reject" icon="close" variant="danger" flex onPress={() => setReason({ status: 'rejected', label: 'Reject requisition' })} />
        <Button title="Approve" icon="checkmark" variant="approve" flex disabled={!!maker} loading={acting === 'approved'}
          onPress={() => confirm('approved', 'Approve', `Approve ${fmtKES(req.amount)} for "${req.title}"?`)} />
      </>
    ) : null;
  } else if (req.status === 'approved' && !req.linkedVoucher) {
    actions = (
      <>
        {canUpdate ? <Button title="Cancel" variant="outline" flex onPress={() => setReason({ status: 'cancelled', label: 'Cancel requisition' })} /> : null}
        {canVoucher ? <Button title="Create voucher" icon="receipt-outline" flex onPress={createVoucher} /> : null}
      </>
    );
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <SummaryHeader
          overline={req.requisitionNo}
          title={req.title}
          subtitle={propertyName}
          status={req.status}
          statusTone={sc.tone}
          amount={fmtKES(req.amount)}
          meta={[
            { icon: 'calendar-outline', text: fmtDate(req.requestDate ?? req.createdAt) },
            { icon: 'person-outline', text: personName(req.requestedBy) || null },
            { icon: 'storefront-outline', text: req.serviceProvider?.name },
          ]}
        />

        {pri ? (
          <View style={styles.priRow}>
            <Text style={styles.priLabel}>Priority</Text>
            <StatusPill label={pri.label} tone={pri.tone} />
          </View>
        ) : null}

        {req.status === 'rejected' && req.rejectionReason ? (
          <Notice tone="danger" text={`Rejected${personName(req.rejectedBy) ? ` by ${personName(req.rejectedBy)}` : ''}: ${req.rejectionReason}`} />
        ) : null}

        {req.description ? (
          <Section title="Description">
            <Text style={styles.body}>{req.description}</Text>
          </Section>
        ) : null}

        {req.linkedVoucher ? (
          <Section title="Payment voucher">
            <KeyValue
              label="Voucher"
              value={req.linkedVoucher.voucherNo ?? 'View voucher'}
              onPress={() => router.push(`/accounting/vouchers/${req.linkedVoucher!._id}` as any)}
              last
            />
          </Section>
        ) : null}

        <Section title="History">
          <KeyValue label="Created" value={fmtDate(req.createdAt)} />
          <KeyValue label="Requested by" value={personName(req.requestedBy)} />
          <KeyValue label="Approved by" value={personName(req.approvedBy)} last />
        </Section>
      </ScrollView>

      <ActionBar note={note || undefined}>{actions}</ActionBar>

      <ReasonSheet
        visible={!!reason}
        title={reason?.label ?? ''}
        message={reason?.status === 'rejected' ? 'The requester will see this reason.' : undefined}
        required={reason?.status === 'rejected'}
        confirmLabel={reason?.status === 'rejected' ? 'Reject' : 'Cancel requisition'}
        confirmVariant="danger"
        onCancel={() => setReason(null)}
        onConfirm={(text) => { const st = reason!.status; setReason(null); applyStatus(st, { reason: text || undefined }); }}
      />
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll:   { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:     { fontSize: 14, lineHeight: 21, color: color.text, paddingVertical: space.md },
  priRow:   { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.xs },
  priLabel: { fontSize: 13, color: color.textMuted, fontWeight: '600' },
});

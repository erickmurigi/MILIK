import { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, RefreshControl, Pressable, StyleSheet } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SummaryHeader, Section, ActionBar, Button, ErrorState, Notice, StatusPill, theme, tones,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { useApprovals } from '../../../../hooks/useApprovals';
import { apiError, fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { milikAlert } from '../../../../components/milik/dialog';

type Person = { _id?: string; surname?: string; otherNames?: string } | null;
type Acct = { _id: string; name: string; code?: string };

type JournalLine = {
  _id?: string;
  account?: Acct | string;
  description?: string;
  debit: number;
  credit: number;
};

type Journal = {
  _id: string;
  journalNo?: string;
  reference?: string;
  narration: string;
  date: string;
  status: 'draft' | 'posted' | 'reversed' | string;
  approvalStatus?: 'not_required' | 'pending_review' | 'reviewed' | 'approved' | 'rejected' | string;
  amount?: number;
  createdAt: string;
  createdBy?: Person | string;
  postedBy?: Person;
  reversedBy?: Person;
  lines?: JournalLine[];
  debitAccount?: Acct | null;
  creditAccount?: Acct | null;
};

const personName = (p?: Person | string) => (p && typeof p === 'object' ? [p.otherNames, p.surname].filter(Boolean).join(' ') : '');

// Posting state (status) and approval workflow (approvalStatus) are separate fields on the server.
const POSTING: Record<string, { tone: Tone; label: string }> = {
  draft: { tone: 'neutral', label: 'Draft' },
  posted: { tone: 'success', label: 'Posted' },
  reversed: { tone: 'danger', label: 'Reversed' },
};
const APPROVAL: Record<string, { tone: Tone; label: string }> = {
  pending_review: { tone: 'warning', label: 'Awaiting review' },
  reviewed: { tone: 'info', label: 'Reviewed' },
  approved: { tone: 'brand', label: 'Approved' },
  rejected: { tone: 'danger', label: 'Rejected' },
};

export default function JournalDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { can, selfBlock, requireJournalApproval } = useApprovals();

  const [journal, setJournal] = useState<Journal | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [acting, setActing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    isRefresh ? setRefreshing(true) : setLoading(true);
    try {
      const { data } = await api.get(`/journals/${id}`);
      setJournal(data?.data ?? data);
      setError(null);
    } catch (err) {
      setError(apiError(err, 'Could not load this journal entry.'));
    } finally { setLoading(false); setRefreshing(false); }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const run = (endpoint: string, label: string, confirm?: string, destructive?: boolean) => {
    const go = async () => {
      setActing(endpoint);
      try {
        await api.post(`/journals/${id}/${endpoint}`, {});
        await load(true);
      } catch (err) {
        milikAlert('Not done', apiError(err, `Could not ${label.toLowerCase()} this journal.`));
      } finally { setActing(null); }
    };
    if (!confirm) return go();
    milikAlert(label, confirm, [
      { text: 'Cancel', style: 'cancel' },
      { text: label, style: destructive ? 'destructive' : 'default', onPress: go },
    ]);
  };

  if (loading) return <MilikLoader fullscreen />;
  if (!journal) return (
    <Screen><ErrorState message={error ?? 'Journal entry not found'} onRetry={() => load()} /></Screen>
  );

  // Older single-pair journals carry debit/credit accounts instead of lines.
  const amount = Number(journal.amount ?? 0);
  const lines: JournalLine[] = journal.lines?.length
    ? journal.lines
    : [
        journal.debitAccount ? { account: journal.debitAccount, debit: amount, credit: 0 } : null,
        journal.creditAccount ? { account: journal.creditAccount, debit: 0, credit: amount } : null,
      ].filter(Boolean) as JournalLine[];
  const totalDr = lines.reduce((t, l) => t + Number(l.debit || 0), 0);
  const totalCr = lines.reduce((t, l) => t + Number(l.credit || 0), 0);

  const posting = POSTING[journal.status] ?? POSTING.draft;
  const appr = journal.approvalStatus && APPROVAL[journal.approvalStatus];
  const isDraft = journal.status === 'draft';
  const state = journal.approvalStatus || 'not_required';

  // Rights, as the server checks them.
  const canUpdate = can('journals', 'update', 'accounts');
  const canProcess = can('journals', 'process', 'accounts');
  const canApprove = can('journals', 'approve', 'accounts');
  const canReverse = can('journals', 'reverse', 'accounts');
  const maker = selfBlock(journal.createdBy, 'journal entry');
  const approveReason = !canApprove ? "You don't have the right to approve journals." : maker;

  let note = '';
  let actions: React.ReactNode = null;
  if (isDraft && (state === 'not_required' || state === 'rejected')) {
    const postBlocked = state === 'rejected'
      ? 'This journal was rejected. Edit it on the web and submit it for review again.'
      : requireJournalApproval ? 'Journals must be approved before posting. Submit it for review.' : '';
    note = !canUpdate && !canProcess ? "You don't have the right to submit or post journals." : postBlocked;
    actions = (
      <>
        {canUpdate && state !== 'rejected' ? (
          <Button title="Submit for review" icon="send-outline" variant="outline" flex loading={acting === 'submit'}
            onPress={() => run('submit', 'Submit', 'Send this journal for review and approval?')} />
        ) : null}
        {canProcess && !postBlocked ? (
          <Button title="Post" icon="checkmark-done" flex loading={acting === 'post'}
            onPress={() => run('post', 'Post', 'Post this journal to the ledger? This updates account balances.')} />
        ) : null}
      </>
    );
  } else if (isDraft && (state === 'pending_review' || state === 'reviewed')) {
    note = approveReason || 'Waiting for approval before it can be posted.';
    actions = canApprove ? (
      <>
        <Button title="Reject" icon="close" variant="danger" flex loading={acting === 'reject'}
          onPress={() => run('reject', 'Reject', 'Reject this journal? The preparer will need to correct and resubmit it.', true)} />
        <Button title="Approve" icon="checkmark" variant="approve" flex disabled={!!maker} loading={acting === 'approve'}
          onPress={() => run('approve', 'Approve', 'Approve this journal for posting?')} />
      </>
    ) : null;
  } else if (isDraft && state === 'approved') {
    note = canProcess ? '' : "Approved. You don't have the right to post journals.";
    actions = canProcess ? (
      <Button title="Post to ledger" icon="checkmark-done" flex loading={acting === 'post'}
        onPress={() => run('post', 'Post', 'Post this approved journal to the ledger?')} />
    ) : null;
  } else if (journal.status === 'posted' && canReverse) {
    actions = (
      <Button title="Reverse" icon="arrow-undo-outline" variant="danger" flex loading={acting === 'reverse'}
        onPress={() => run('reverse', 'Reverse', 'Create a reversing entry for this journal?', true)} />
    );
  }

  const title = journal.journalNo || journal.reference || 'Journal entry';

  return (
    <>
      <Stack.Screen options={{ title }} />
      <Screen>
        <ScrollView
          contentContainerStyle={styles.scroll}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor={theme.color.primary} />}
          showsVerticalScrollIndicator={false}
        >
          <SummaryHeader
            overline={[journal.journalNo, journal.reference].filter(Boolean).join(' · ') || undefined}
            title={journal.narration || 'Journal entry'}
            status={posting.label}
            statusTone={posting.tone}
            amount={fmtKES(totalDr || amount)}
            meta={[
              { icon: 'calendar-outline', text: fmtDate(journal.date) },
              { icon: 'person-outline', text: personName(journal.createdBy) || null },
            ]}
          />

          {appr ? (
            <View style={styles.apprRow}>
              <Text style={styles.apprLabel}>Approval</Text>
              <StatusPill label={appr.label} tone={appr.tone} />
            </View>
          ) : null}

          {requireJournalApproval && isDraft && state === 'not_required' ? (
            <Notice tone="warning" text="Your company requires journals to be approved before posting." />
          ) : null}

          <Section title={`Lines · ${lines.length}`} padded={false}>
            <View style={styles.thead}>
              <Text style={[styles.th, { flex: 1 }]}>Account</Text>
              <Text style={[styles.th, styles.num]}>Debit</Text>
              <Text style={[styles.th, styles.num]}>Credit</Text>
            </View>
            {lines.map((line, i) => {
              const acct = typeof line.account === 'object' ? line.account : null;
              const open = acct?._id ? () => router.push(`/accounting/chart-of-accounts/${acct._id}` as any) : undefined;
              return (
                <Pressable key={line._id ?? i} onPress={open} disabled={!open}
                  style={({ pressed }) => [styles.tr, pressed && { backgroundColor: theme.color.pressed }]}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[styles.acct, open && styles.acctLink]} numberOfLines={1}>{acct?.name ?? '—'}</Text>
                    <Text style={styles.acctSub} numberOfLines={1}>
                      {[acct?.code, line.description].filter(Boolean).join(' · ')}
                    </Text>
                  </View>
                  <Text style={[styles.td, styles.num]}>{line.debit > 0 ? fmtKES(line.debit).replace('KES ', '') : ''}</Text>
                  <Text style={[styles.td, styles.num]}>{line.credit > 0 ? fmtKES(line.credit).replace('KES ', '') : ''}</Text>
                </Pressable>
              );
            })}
            <View style={styles.tfoot}>
              <Text style={[styles.tfLabel, { flex: 1 }]}>Total</Text>
              <Text style={[styles.tfTotal, styles.num]}>{fmtKES(totalDr).replace('KES ', '')}</Text>
              <Text style={[styles.tfTotal, styles.num]}>{fmtKES(totalCr).replace('KES ', '')}</Text>
            </View>
          </Section>

          {personName(journal.postedBy) || personName(journal.reversedBy) ? (
            <Section title="History">
              <View style={{ paddingVertical: theme.space.sm, gap: 6 }}>
                {personName(journal.postedBy) ? <Text style={styles.hist}>Posted by {personName(journal.postedBy)}</Text> : null}
                {personName(journal.reversedBy) ? <Text style={[styles.hist, { color: tones.danger.fg }]}>Reversed by {personName(journal.reversedBy)}</Text> : null}
              </View>
            </Section>
          ) : null}
        </ScrollView>

        <ActionBar note={note || undefined}>{actions}</ActionBar>
      </Screen>
    </>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll:    { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  apprRow:   { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.xs },
  apprLabel: { fontSize: 13, color: color.textMuted, fontWeight: '600' },
  thead:     { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: 8, backgroundColor: color.primary },
  th:        { fontSize: 10.5, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase', color: '#fff' },
  num:       { width: 92, textAlign: 'right', fontVariant: ['tabular-nums'] },
  tr:        { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.divider, backgroundColor: color.surface },
  acct:      { fontSize: 13.5, fontWeight: '600', color: color.text },
  acctLink:  { color: color.primary },
  acctSub:   { fontSize: 11.5, color: color.textMuted, marginTop: 1 },
  td:        { fontSize: 13, color: color.text },
  tfoot:     { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: 10, backgroundColor: color.surfaceAlt },
  tfLabel:   { fontSize: 10.5, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase', color: color.textSecondary },
  tfTotal:   { fontSize: 13, fontWeight: '800', color: color.text },
  hist:      { fontSize: 13, color: color.textSecondary },
});

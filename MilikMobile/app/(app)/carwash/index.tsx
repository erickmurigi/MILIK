import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, RefreshControl, ActivityIndicator } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import api from '../../../services/api';
import MilikLoader from '../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../components/ui/PmsStates';
import {
  Screen, Section, StatStrip, ListRow, RowSeparator, EmptyState, ErrorState, Notice, Fab, theme, tones,
} from '../../../components/milik';
import { useReloadOnFocus } from '../../../hooks/usePmsList';
import { fmtDate, fmtKES, todayISO } from '../../../utils/pmsFormat';
import {
  JOB_STATUS_STYLE, PAY_STATUS_STYLE, cwError, fmtTime, jobNet, jobStatusLabel, listOf, stepDate,
} from '../../../utils/carwash';

type Summary = {
  jobsCount?:    number;
  totalRevenue:  number;
  cashTotal:     number;
  mpesaTotal:    number;
  statusCounts:  Record<string, number>;
};

type Job = {
  _id:            string;
  jobNumber?:     string;
  jobType?:       string;
  plateNumber?:   string;
  itemDescription?: string;
  vehicleType?:   string;
  serviceName?:   string;
  status:         string;
  price:          number;
  discountAmount?: number;
  paymentStatus?: string;
  createdAt:      string;
  customerName?:  string;
};

// The five stages a job spends time in. "Paid" is not a stage (it follows the payment) and is shown on each job instead.
const QUEUE_ITEMS = [
  { key: 'waiting', label: 'Waiting' },
  { key: 'washing', label: 'Washing' },
  { key: 'drying',  label: 'Drying'  },
  { key: 'ready',   label: 'Ready'   },
  { key: 'done',    label: 'Done'    },
] as const;

export default function CarWashDashboard() {
  const router = useRouter();
  const [date,             setDate]             = useState(todayISO());
  const [summary,          setSummary]          = useState<Summary | null>(null);
  const [jobs,             setJobs]             = useState<Job[]>([]);
  const [mpesaUnallocated, setMpesaUnallocated] = useState(0);
  const [loading,          setLoading]          = useState(true);
  const [busy,             setBusy]             = useState(false);
  const [refreshing,       setRefreshing]       = useState(false);
  const [error,            setError]            = useState<string | null>(null);
  const [partialError,     setPartialError]     = useState<string | null>(null);
  const reqRef = useRef(0);

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent' = 'silent') => {
    const id = ++reqRef.current;
    if (mode === 'refresh') setRefreshing(true); else if (mode === 'silent') setBusy(true);
    const [sumRes, jobsRes, mpesaRes] = await Promise.allSettled([
      api.get('/carwash/reports/daily-summary', { params: { date } }),
      api.get('/carwash/jobs', { params: { date, limit: 20 } }),
      api.get('/carwash/mpesa/notifications', { params: { status: 'unmatched', limit: 1 } }),
    ]);
    if (id !== reqRef.current) return;   // a newer request (another date) owns the screen now

    if (sumRes.status === 'fulfilled') {
      const s = sumRes.value.data?.data ?? sumRes.value.data;
      setSummary(s && typeof s === 'object' ? s : null);
    } else setSummary(null);

    if (jobsRes.status === 'fulfilled') setJobs(listOf<Job>(jobsRes.value.data, 'jobs'));
    else setJobs([]);

    if (mpesaRes.status === 'fulfilled') {
      const rows: { _id: string; count: number }[] = mpesaRes.value.data?.data?.summary ?? [];
      setMpesaUnallocated(Number(rows.find(r => r._id === 'unmatched')?.count ?? 0));
    } else setMpesaUnallocated(0);     // the M-Pesa alert is optional (needs payments access)

    if (sumRes.status === 'rejected' && jobsRes.status === 'rejected') {
      setError(cwError(sumRes.reason, 'Could not load the dashboard.'));
      setPartialError(null);
    } else {
      setError(null);
      const failed = sumRes.status === 'rejected' ? sumRes.reason : jobsRes.status === 'rejected' ? jobsRes.reason : null;
      setPartialError(failed ? cwError(failed, 'Part of the dashboard could not be loaded.') : null);
    }
    setLoading(false); setRefreshing(false); setBusy(false);
  }, [date]);

  useEffect(() => { load('silent'); }, [load]);
  useReloadOnFocus(() => load('silent'));

  const counts     = summary?.statusCounts ?? {};
  const revenue    = Number(summary?.totalRevenue ?? 0);
  const cashTotal  = Number(summary?.cashTotal    ?? 0);
  const mpesaTotal = Number(summary?.mpesaTotal   ?? 0);
  const jobsCount  = summary?.jobsCount ?? 0;
  const isToday    = date === todayISO();
  const dayLabel   = fmtDate(date);

  if (loading) return <MilikLoader fullscreen />;

  if (error && !summary && jobs.length === 0) {
    return <Screen><ErrorState message={error} onRetry={() => { setLoading(true); load('initial'); }} /></Screen>;
  }

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
      >
        {/* Date stepper */}
        <View style={styles.stepper}>
          <Pressable style={({ pressed }) => [styles.stepBtn, pressed && styles.pressed]} hitSlop={6} onPress={() => setDate(d => stepDate(d, -1))} accessibilityLabel="Previous day">
            <Ionicons name="chevron-back" size={18} color={theme.color.primary} />
          </Pressable>
          <Pressable style={styles.stepLabel} onPress={() => setDate(todayISO())} disabled={isToday} accessibilityLabel={isToday ? undefined : 'Go to today'}>
            <View style={styles.stepLabelRow}>
              <Text style={styles.stepLabelTxt}>{isToday ? `Today · ${dayLabel}` : dayLabel}</Text>
              {busy ? <ActivityIndicator size="small" color={theme.color.primary} /> : null}
            </View>
            {!isToday ? <Text style={styles.stepLabelSub}>Tap to go to today</Text> : null}
          </Pressable>
          <Pressable style={({ pressed }) => [styles.stepBtn, pressed && styles.pressed]} hitSlop={6} onPress={() => setDate(d => stepDate(d, 1))} accessibilityLabel="Next day">
            <Ionicons name="chevron-forward" size={18} color={theme.color.primary} />
          </Pressable>
        </View>

        {partialError ? <ErrorBanner message={partialError} onRetry={() => load('silent')} /> : null}

        {/* Collections */}
        <Section title={isToday ? "Today's collections" : `Collections · ${dayLabel}`} padded={false}>
          <View style={styles.revenue}>
            <Text style={theme.type.amount}>{fmtKES(revenue)}</Text>
            <Text style={styles.revenueSub}>{jobsCount} job{jobsCount === 1 ? '' : 's'} booked</Text>
          </View>
          <StatStrip items={[
            { label: 'Cash',   value: fmtKES(cashTotal) },
            { label: 'M-Pesa', value: fmtKES(mpesaTotal) },
            { label: 'Other',  value: fmtKES(Math.max(0, revenue - cashTotal - mpesaTotal)) },
          ]} />
        </Section>

        {/* Queue */}
        <Section title="Queue" padded={false}>
          <View style={styles.queue}>
            {QUEUE_ITEMS.map((q, i) => {
              const count = counts[q.key] ?? 0;
              const tone = tones[JOB_STATUS_STYLE[q.key].tone];
              return (
                <Pressable
                  key={q.key}
                  style={({ pressed }) => [styles.queueCell, i > 0 && styles.queueDivider, pressed && styles.pressed]}
                  onPress={() => router.push(`/carwash/jobs?status=${q.key}&date=${date}` as any)}
                  accessibilityLabel={`${q.label}: ${count}`}
                >
                  <Text style={[styles.queueCount, { color: count > 0 ? tone.fg : theme.color.textFaint }]}>{count}</Text>
                  <Text style={styles.queueLabel} numberOfLines={1}>{q.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </Section>

        {mpesaUnallocated > 0 ? (
          <Pressable onPress={() => router.push('/carwash/mpesa' as any)} accessibilityRole="button">
            <Notice
              tone="accent"
              icon="phone-portrait-outline"
              text={`${mpesaUnallocated} unallocated M-Pesa payment${mpesaUnallocated > 1 ? 's' : ''}. Tap to allocate.`}
            />
          </Pressable>
        ) : null}

        <Section padded={false}>
          <ListRow leadingIcon="add-circle-outline" title="New job" subtitle="Book a vehicle or carpet" chevron onPress={() => router.push('/carwash/jobs/new' as any)} />
          <RowSeparator />
          <ListRow leadingIcon="list-outline" title="All jobs" subtitle="Search, filter and update jobs" chevron onPress={() => router.push('/carwash/jobs' as any)} />
          <RowSeparator />
          <ListRow leadingIcon="phone-portrait-outline" title="M-Pesa payments" subtitle="Allocate payments to jobs" chevron onPress={() => router.push('/carwash/mpesa' as any)} />
        </Section>

        {/* Jobs on the day */}
        <Section
          title={isToday ? "Today's jobs" : `Jobs · ${dayLabel}`}
          padded={false}
          right={
            <Pressable hitSlop={10} onPress={() => router.push(`/carwash/jobs?date=${date}` as any)}>
              <Text style={styles.seeAll}>See all</Text>
            </Pressable>
          }
        >
          {jobs.length === 0 ? (
            <EmptyState icon="car-outline" title={isToday ? 'No jobs yet today' : 'No jobs on this day'} message="Jobs you book will appear here." />
          ) : (
            jobs.slice(0, 10).map((job, i) => {
              const sc = JOB_STATUS_STYLE[job.status] ?? JOB_STATUS_STYLE.cancelled;
              const ps = PAY_STATUS_STYLE[job.paymentStatus ?? 'unpaid'] ?? PAY_STATUS_STYLE.unpaid;
              const isCarpet = job.jobType === 'carpet';
              const who = (isCarpet ? job.itemDescription : '') || job.customerName || job.vehicleType || job.serviceName || 'Walk-in';
              const showPay = job.status !== 'cancelled' && job.paymentStatus !== 'unpaid';
              return (
                <View key={job._id}>
                  {i > 0 ? <RowSeparator /> : null}
                  <ListRow
                    title={`${isCarpet ? 'Carpet' : (job.plateNumber || '—')} · ${who}`}
                    meta={`${fmtTime(job.createdAt)}${job.jobNumber ? ` · #${job.jobNumber}` : ''}${showPay ? ` · ${ps.label}` : ''}`}
                    amount={fmtKES(jobNet(job))}
                    statusLabel={jobStatusLabel(job.status, job.jobType)}
                    statusTone={sc.tone}
                    onPress={() => router.push(`/carwash/jobs/${job._id}` as any)}
                  />
                </View>
              );
            })
          )}
        </Section>
      </ScrollView>

      <Fab label="New job" onPress={() => router.push('/carwash/jobs/new' as any)} />
    </Screen>
  );
}

const { color, space, radius } = theme;
const styles = StyleSheet.create({
  scroll:  { padding: space.lg, gap: space.md, paddingBottom: 110 },
  pressed: { backgroundColor: color.pressed },

  stepper:      { flexDirection: 'row', alignItems: 'center', backgroundColor: color.surface, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, overflow: 'hidden' },
  stepBtn:      { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  stepLabel:    { flex: 1, alignItems: 'center', paddingVertical: space.sm },
  stepLabelRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  stepLabelTxt: { ...theme.type.heading, color: color.primary },
  stepLabelSub: { fontSize: 11, color: color.textMuted, marginTop: 1 },

  revenue:    { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.sm, gap: 2, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.divider },
  revenueSub: { fontSize: 12, color: color.textMuted },

  queue:        { flexDirection: 'row' },
  queueCell:    { flex: 1, alignItems: 'center', paddingVertical: space.md, gap: 2 },
  queueDivider: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: color.border },
  queueCount:   { fontSize: 20, fontWeight: '800', fontVariant: ['tabular-nums'] },
  queueLabel:   { fontSize: 11, fontWeight: '600', color: color.textMuted },

  seeAll: { fontSize: 12, fontWeight: '700', color: color.primary },
});

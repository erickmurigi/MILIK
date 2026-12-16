import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import api from '../../../services/api';
import MilikLoader from '../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../components/ui/PmsStates';
import { Screen, Section, StatStrip, ListRow, RowSeparator, ErrorState, theme } from '../../../components/milik';
import type { Tone } from '../../../components/milik';
import { useReloadOnFocus } from '../../../hooks/usePmsList';
import { fmtDate } from '../../../utils/pmsFormat';
import { hrError, personName, refLabel, type HrStats } from '../../../utils/hr';

type Icon = React.ComponentProps<typeof Ionicons>['name'];

const QUICK_ACTIONS: { label: string; icon: Icon; route: string; count?: (s: HrStats, pending: number) => number }[] = [
  { label: 'Employees',  icon: 'people-outline',   route: '/hr/employees',  count: s => s.total ?? 0 },
  { label: 'Leave',      icon: 'calendar-outline', route: '/hr/leave',      count: (_s, pending) => pending },
  { label: 'Attendance', icon: 'time-outline',     route: '/hr/attendance' },
];

const daysUntil = (d?: string | null) =>
  d ? Math.max(0, Math.ceil((new Date(d).getTime() - Date.now()) / 86400000)) : null;

export default function HRDashboardScreen() {
  const router = useRouter();
  const [stats,      setStats]      = useState<HrStats | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const reqRef = useRef(0);

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent' = 'initial') => {
    const req = ++reqRef.current;
    if (mode === 'initial') setLoading(true);
    else if (mode === 'refresh') setRefreshing(true);
    try {
      const { data } = await api.get('/hr/employees/stats');
      if (req !== reqRef.current) return;
      setStats(data && typeof data === 'object' ? (data as HrStats) : {});
      setError(null);
    } catch (err) {
      if (req !== reqRef.current) return;
      setError(hrError(err, 'Could not load the HR summary.'));
    } finally {
      if (req === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  // pending leaves / headcount change after approving leave or editing staff elsewhere
  useReloadOnFocus(useCallback(() => { load('silent'); }, [load]));

  const s = stats ?? {};
  const departments = useMemo(
    () => (s.byDepartment ?? []).filter(d => d.name !== 'Unassigned').length,
    [s.byDepartment],
  );
  const maxDept = useMemo(() => Math.max(1, ...(s.byDepartment ?? []).map(d => d.count)), [s.byDepartment]);
  const male   = s.byGender?.Male   ?? 0;
  const female = s.byGender?.Female ?? 0;
  const pending = s.pendingLeave ?? 0;

  const alerts: { key: string; text: string; route: string; icon: Icon; tag: string; tone: Tone }[] = [];
  if (pending > 0) alerts.push({ key: 'leave', text: `${pending} leave application${pending > 1 ? 's' : ''} to approve`, route: '/hr/leave', icon: 'calendar-outline', tag: 'Pending', tone: 'warning' });
  if ((s.suspended ?? 0) > 0) alerts.push({ key: 'susp', text: `${s.suspended} employee${(s.suspended ?? 0) > 1 ? 's' : ''} suspended`, route: '/hr/employees?status=Suspended', icon: 'pause-circle-outline', tag: 'Suspended', tone: 'danger' });
  const probEnding = s.probationEndingSoon ?? [];
  if (probEnding.length > 0) alerts.push({ key: 'prob', text: `${probEnding.length} probation${probEnding.length > 1 ? 's' : ''} ending within 30 days`, route: '/hr/employees?status=Probation', icon: 'hourglass-outline', tag: 'Probation', tone: 'info' });

  if (loading) return <MilikLoader fullscreen />;
  if (!stats) {
    return <Screen><ErrorState message={error ?? 'Could not load the HR summary.'} onRetry={() => load()} /></Screen>;
  }

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
      >
        {error ? <View style={{ marginHorizontal: -space.lg }}><ErrorBanner message={error} onRetry={() => load()} /></View> : null}

        <Section title="Workforce">
          <View style={styles.body}>
            <Text style={theme.type.amount}>{s.total ?? 0}</Text>
            <Text style={styles.caption}>Total staff · {male} male / {female} female</Text>
            <View style={{ marginTop: space.md }}>
              <StatStrip items={[
                { label: 'Active', value: String(s.active ?? 0), tone: 'success' },
                { label: 'On probation', value: String(s.probation ?? 0) },
                { label: 'On leave today', value: String(s.onLeaveToday ?? 0) },
                { label: 'Departments', value: String(departments) },
              ]} />
            </View>
          </View>
        </Section>

        {alerts.length > 0 ? (
          <Section title="Needs attention" padded={false}>
            {alerts.map((a, i) => (
              <View key={a.key}>
                {i > 0 ? <RowSeparator /> : null}
                <ListRow leadingIcon={a.icon} title={a.text} status={a.key} statusLabel={a.tag} statusTone={a.tone} chevron onPress={() => router.push(a.route as any)} />
              </View>
            ))}
          </Section>
        ) : null}

        <Section title="Go to" padded={false}>
          {QUICK_ACTIONS.map((a, i) => (
            <View key={a.label}>
              {i > 0 ? <RowSeparator /> : null}
              <ListRow
                leadingIcon={a.icon}
                title={a.label}
                amount={a.count != null ? String(a.count(s, pending)) : undefined}
                chevron
                onPress={() => router.push(a.route as any)}
              />
            </View>
          ))}
        </Section>

        {(s.byDepartment ?? []).length > 0 ? (
          <Section title="Headcount by department">
            <View style={styles.body}>
              {(s.byDepartment ?? []).map((d, i) => (
                <View key={`${d.name}-${i}`} style={styles.barRow}>
                  <Text style={styles.barLabel} numberOfLines={1}>{d.name}</Text>
                  <View style={styles.barTrack}>
                    <View style={[styles.barFill, { width: `${Math.max(4, (d.count / maxDept) * 100)}%` }]} />
                  </View>
                  <Text style={styles.barVal}>{d.count}</Text>
                </View>
              ))}
            </View>
          </Section>
        ) : null}

        {Object.values(s.byType ?? {}).some(n => n > 0) ? (
          <Section title="Employment type">
            <View style={styles.body}>
              <StatStrip items={(['Permanent', 'Contract', 'Casual', 'Intern'] as const)
                .filter(t => (s.byType?.[t] ?? 0) > 0)
                .map(t => ({ label: t, value: String(s.byType?.[t] ?? 0) }))} />
            </View>
          </Section>
        ) : null}

        {probEnding.length > 0 ? (
          <Section title="Ending probation in 30 days" padded={false}>
            {probEnding.map((e, i) => {
              const left = daysUntil(e.probationEndDate);
              return (
                <View key={e._id}>
                  {i > 0 ? <RowSeparator /> : null}
                  <ListRow
                    title={personName(e)}
                    subtitle={`${refLabel(e.department) || 'No department'} · ends ${fmtDate(e.probationEndDate)}`}
                    status={left != null ? 'probation' : undefined}
                    statusLabel={left != null ? (left === 0 ? 'Today' : `${left}d`) : undefined}
                    statusTone={left != null && left <= 7 ? 'warning' : 'info'}
                    onPress={() => router.push(`/hr/employees/${e._id}` as any)}
                  />
                </View>
              );
            })}
          </Section>
        ) : null}

        {(s.recentJoiners ?? []).length > 0 ? (
          <Section title="Recent joiners" padded={false}>
            {(s.recentJoiners ?? []).map((e, i) => (
              <View key={e._id}>
                {i > 0 ? <RowSeparator /> : null}
                <ListRow
                  title={personName(e)}
                  subtitle={[refLabel(e.designation), refLabel(e.department)].filter(Boolean).join(' · ') || 'No designation'}
                  meta={fmtDate(e.dateJoined)}
                  onPress={() => router.push(`/hr/employees/${e._id}` as any)}
                />
              </View>
            ))}
          </Section>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const { color, space, radius } = theme;
const styles = StyleSheet.create({
  scroll:   { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:     { paddingVertical: space.md, gap: space.sm },
  caption:  { fontSize: 12, color: color.textMuted, marginTop: -space.xs },
  barRow:   { flexDirection: 'row', alignItems: 'center', gap: space.md },
  barLabel: { width: 96, fontSize: 12.5, color: color.textSecondary, fontWeight: '600' },
  barTrack: { flex: 1, height: 8, borderRadius: radius.sm, backgroundColor: color.surfaceAlt, overflow: 'hidden' },
  barFill:  { height: 8, borderRadius: radius.sm, backgroundColor: color.primary },
  barVal:   { width: 32, textAlign: 'right', fontSize: 13, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
});

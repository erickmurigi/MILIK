import { useCallback, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView,
  Pressable, RefreshControl, StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSelector } from 'react-redux';
import { RootState } from '../../../redux/store';
import { theme } from '../../../constants/theme';
import api from '../../../services/api';
import { CompanyLogo, KeyValue, Section, StatStrip } from '../../../components/milik';
import type { Tone } from '../../../components/milik';
import UpdateBanner from '../../../components/ui/UpdateBanner';
import LicenceNotice from '../../../components/ui/LicenceNotice';
import { savedSince } from '../../../services/memory';
import { HomeFigures, HomeSnapshot, lastHomeFigures, loadHomeFigures } from '../../../services/homeFigures';
import { fmtNumber } from '../../../utils/pmsFormat';
import { fmtTime } from '../../../utils/carwash';

const REFRESH_AFTER_MS = 60_000;

type Module = {
  key:      string;
  label:    string;
  icon:     string;
  route:    string;
  // optional: which companyModules value enables this
  moduleKey?: string;
};

const ALL_MODULES: Module[] = [
  {
    key:       'pms',
    label:     'Property Management',
    icon:      'business-outline',
    route:     '/pms',
    moduleKey: 'propertyManagement',
  },
  {
    key:       'carwash',
    label:     'Car Wash',
    icon:      'car-outline',
    route:     '/carwash',
    moduleKey: 'carwash',
  },
  {
    key:       'accounting',
    label:     'Accounting',
    icon:      'calculator-outline',
    route:     '/accounting',
    moduleKey: 'accounts',
  },
  {
    key:       'sales',
    label:     'Property Sales',
    icon:      'home-outline',
    route:     '/sales',
    moduleKey: 'propertySale',
  },
  {
    key:       'hr',
    label:     'Human Resources',
    icon:      'people-circle-outline',
    route:     '/hr',
    moduleKey: 'hr',
  },
  {
    key:       'inventory',
    label:     'Inventory',
    icon:      'cube-outline',
    route:     '/inventory',
    moduleKey: 'inventory',
  },
];

type Stat = { label: string; value: string; tone?: Tone };
type Job  = { label: string; count: number; tone: Tone; to: string };

const kes = (n: number) => `KES ${fmtNumber(n, 0)}`;
const thisMonth = () => ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][new Date().getMonth()];

// Modules with figures to show. A figure this user may not see is undefined and is left out.
const MODULE_STATS: Record<string, (f: HomeFigures) => (Stat | null)[]> = {
  propertyManagement: ({ pms }) => [
    pms?.collected !== undefined ? { label: `Collected in ${thisMonth()}`, value: kes(pms.collected) } : null,
    pms?.arrears   !== undefined ? { label: 'Arrears', value: kes(pms.arrears), tone: pms.arrears > 0 ? 'danger' : undefined } : null,
    // beside the two money figures there is only room for one more when they are hidden
    pms?.occupancy !== undefined && pms.collected === undefined
      ? { label: 'Occupancy', value: `${Math.min(100, Math.round(pms.occupancy))}%` } : null,
  ],
  carwash: ({ wash }) => [
    wash?.revenue !== undefined ? { label: 'Takings today', value: kes(wash.revenue) } : null,
    wash?.jobs    !== undefined ? { label: 'Jobs today', value: fmtNumber(wash.jobs) } : null,
  ],
  propertySale: ({ sales }) => [
    sales?.listings !== undefined ? { label: 'Available to sell', value: fmtNumber(sales.listings) } : null,
    sales?.deals    !== undefined ? { label: 'Active deals', value: fmtNumber(sales.deals) } : null,
  ],
};

const waitingJobs = (f: HomeFigures): Job[] => ([
  { label: 'Payments to match',               count: f.pmsMpesa?.unmatched, tone: 'warning', to: '/pms/collections' },
  { label: 'Car wash M-Pesa to match',        count: f.washMpesa?.unmatched, tone: 'warning', to: '/carwash/mpesa' },
  { label: 'Overdue invoices',                count: f.pms?.overdue,        tone: 'danger',  to: '/pms/invoices?status=Issued' },
  { label: 'Maintenance requests pending',   count: f.pms?.repairs,        tone: 'danger',  to: '/pms/maintenance' },
  { label: 'Sales follow-ups overdue',        count: f.sales?.followUps,    tone: 'danger',  to: '/sales/leads?overdue=1' },
] as (Omit<Job, 'count'> & { count?: number })[]).filter((job): job is Job => !!job.count && job.count > 0);

export default function ModulesHomeScreen() {
  const router  = useRouter();
  const { user, company } = useSelector((s: RootState) => s.auth);
  const [unread, setUnread] = useState(0);

  const visibleModules = useMemo(() => {
    const enabled: string[] = company?.modules
      ? Object.entries(company.modules).filter(([, v]) => v).map(([k]) => k)
      : [];
    return enabled.length === 0
      ? ALL_MODULES
      : ALL_MODULES.filter((m) => !m.moduleKey || enabled.includes(m.moduleKey));
  }, [company?.modules]);

  // Real unread count for the bell (the dot used to be always on).
  useFocusEffect(
    useCallback(() => {
      let active = true;
      api.get('/notifications', { params: { isRead: 'false', limit: 1 } })
        .then(({ data }) => { if (active) setUnread(Number(data?.pagination?.total ?? 0)); })
        .catch(() => {});
      return () => { active = false; };
    }, []),
  );

  // The last figures show at once; fresh ones replace them as they arrive.
  const [snapshot,   setSnapshot]   = useState<HomeSnapshot | null>(lastHomeFigures);
  const [loading,    setLoading]    = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [offline,    setOffline]    = useState(false);
  const run = useRef(0);

  const companyId = company?._id ?? company?.id;
  const moduleKeys = useMemo(() => visibleModules.map((m) => m.moduleKey ?? ''), [visibleModules]);

  const load = useCallback(async () => {
    const id = ++run.current;
    setLoading(true);
    const ok = await loadHomeFigures(moduleKeys, (next) => { if (id === run.current) setSnapshot(next); });
    if (id !== run.current) return;
    setOffline(!ok);
    setLoading(false);
    setRefreshing(false);
  }, [moduleKeys]);

  useFocusEffect(
    useCallback(() => {
      const last = lastHomeFigures(); // nothing after switching company, so the other one's figures go
      setSnapshot(last);
      if (!last || Date.now() - last.at > REFRESH_AFTER_MS || savedSince(last.at)) load();
    }, [load, companyId]),
  );

  const figures = snapshot?.figures ?? {};
  const firstLoad = loading && !snapshot;
  const cards = visibleModules
    .filter((m) => m.moduleKey && MODULE_STATS[m.moduleKey])
    .map((m) => ({ ...m, stats: MODULE_STATS[m.moduleKey as string](figures).filter((s): s is Stat => !!s) }))
    .filter((m) => m.stats.length > 0);
  const waiting = waitingJobs(figures);

  const greeting = () => {
    const h = new Date().getHours();
    if (h < 12) return 'Good morning';
    if (h < 17) return 'Good afternoon';
    return 'Good evening';
  };

  const firstName = String(user?.otherNames || user?.surname || user?.name || '').trim().split(' ')[0];

  return (
    <View style={styles.safe}>
      <StatusBar barStyle="light-content" backgroundColor={theme.color.primary} />

      {/* Brand band — the green bar carries identity, like the web navbar */}
      <SafeAreaView edges={['top']} style={styles.band}>
        <View style={styles.bandRow}>
          <CompanyLogo logo={company?.logo} name={company?.companyName} size={42} />
          <View style={{ flex: 1 }}>
            <Text style={styles.company} numberOfLines={1}>{company?.companyName || 'Milik'}</Text>
            <Text style={styles.greeting} numberOfLines={1}>{greeting()}{firstName ? `, ${firstName}` : ''}</Text>
          </View>
          <Pressable
            style={({ pressed }) => [styles.bell, pressed && { backgroundColor: 'rgba(255,255,255,0.16)' }]}
            onPress={() => router.push('/notifications' as any)}
            accessibilityLabel={unread > 0 ? `Alerts, ${unread} unread` : 'Alerts'}
          >
            <Ionicons name="notifications-outline" size={21} color="#fff" />
            {unread > 0 ? (
              <View style={styles.badge}><Text style={styles.badgeTxt}>{unread > 99 ? '99+' : unread}</Text></View>
            ) : null}
          </Pressable>
        </View>
      </SafeAreaView>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={theme.color.primary} />
        }
      >
        <UpdateBanner />
        <LicenceNotice licence={company?.licence} />
        {offline ? (
          <Text style={styles.offline}>
            {snapshot ? `No connection. Figures from ${fmtTime(new Date(snapshot.at).toISOString())}.` : 'No connection. Pull down to try again.'}
          </Text>
        ) : null}

        {firstLoad ? <View style={styles.placeholder} /> : null}
        {cards.map((m) => (
          <Pressable key={m.key} onPress={() => router.push(m.route as any)} accessibilityRole="button" accessibilityLabel={`Open ${m.label}`}>
            <Section title={m.label} padded={false} right={<Ionicons name="chevron-forward" size={14} color={theme.color.textFaint} />}>
              <StatStrip items={m.stats} />
            </Section>
          </Pressable>
        ))}

        {waiting.length > 0 ? (
          <Section title="Needs attention">
            {waiting.map((job, i) => (
              <KeyValue
                key={job.to}
                label={job.label}
                value={fmtNumber(job.count)}
                tone={job.tone}
                strong
                last={i === waiting.length - 1}
                onPress={() => router.push(job.to as any)}
              />
            ))}
          </Section>
        ) : null}

        <Text style={styles.sectionLabel}>Your modules</Text>
        <View style={styles.grid}>
          {visibleModules.map((mod) => (
            <Pressable
              key={mod.key}
              style={({ pressed }) => [styles.tile, pressed && styles.tilePressed]}
              onPress={() => router.push(mod.route as any)}
              accessibilityRole="button"
              accessibilityLabel={mod.label}
            >
              <View style={styles.tileIcon}>
                <Ionicons name={mod.icon as any} size={18} color="#fff" />
              </View>
              <Text style={styles.tileLabel} numberOfLines={2}>{mod.label}</Text>
            </Pressable>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

const { color, radius, space } = theme;

const styles = StyleSheet.create({
  safe:   { flex: 1, backgroundColor: color.background },
  band:   { backgroundColor: color.primary },
  bandRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.lg },
  company:  { fontSize: 17, fontWeight: '800', color: '#fff', letterSpacing: -0.2 },
  greeting: { fontSize: 12.5, color: 'rgba(255,255,255,0.72)', marginTop: 1, fontWeight: '500' },
  bell:     { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  badge:    { position: 'absolute', top: 3, right: 1, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: radius.sm, backgroundColor: color.accent, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: color.primary },
  badgeTxt: { fontSize: 9.5, fontWeight: '800', color: '#fff' },

  scroll:       { padding: space.lg, paddingBottom: 40, gap: space.md },
  offline:      { ...theme.type.small, textAlign: 'center' },
  placeholder:  { height: 92, borderRadius: radius.md, backgroundColor: color.border, opacity: 0.5 },
  sectionLabel: { ...theme.type.overline, marginTop: space.xs },
  grid:         { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: space.md },
  tile: {
    width: '48.5%', minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: space.md, paddingVertical: 10,
    backgroundColor: color.surface, borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth, borderColor: color.border,
  },
  tilePressed: { backgroundColor: color.pressed, borderColor: '#C9DDD3' },
  tileIcon:  { width: 34, height: 34, borderRadius: radius.sm, backgroundColor: color.primary, alignItems: 'center', justifyContent: 'center' },
  tileLabel: { flex: 1, fontSize: 13.5, fontWeight: '700', color: color.text, lineHeight: 18 },
});

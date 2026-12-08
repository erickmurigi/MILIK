import { useCallback, useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView,
  Pressable, StatusBar, Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSelector } from 'react-redux';
import { RootState } from '../../../redux/store';
import { theme } from '../../../constants/theme';
import api from '../../../services/api';

type Module = {
  key:      string;
  label:    string;
  subtitle: string;
  icon:     string;
  route:    string;
  // optional: which companyModules value enables this
  moduleKey?: string;
};

const ALL_MODULES: Module[] = [
  {
    key:       'pms',
    label:     'Property Management',
    subtitle:  'Tenants · Invoices · Maintenance',
    icon:      'business-outline',
    route:     '/pms',
    moduleKey: 'propertyManagement',
  },
  {
    key:       'carwash',
    label:     'Car Wash',
    subtitle:  'Jobs · Payments · Queue',
    icon:      'car-outline',
    route:     '/carwash',
    moduleKey: 'carwash',
  },
  {
    key:       'accounting',
    label:     'Accounting',
    subtitle:  'Journals · Vouchers · Reports',
    icon:      'calculator-outline',
    route:     '/accounting',
    moduleKey: 'accounts',
  },
  {
    key:       'sales',
    label:     'Property Sales',
    subtitle:  'Leads · Deals · Payments',
    icon:      'home-outline',
    route:     '/sales',
    moduleKey: 'propertySale',
  },
  {
    key:       'hr',
    label:     'Human Resources',
    subtitle:  'Employees · Leave · Attendance',
    icon:      'people-circle-outline',
    route:     '/hr',
    moduleKey: 'hr',
  },
  {
    key:       'inventory',
    label:     'Inventory',
    subtitle:  'Products · Stock · POS',
    icon:      'cube-outline',
    route:     '/inventory',
    moduleKey: 'inventory',
  },
];

export default function ModulesHomeScreen() {
  const router  = useRouter();
  const { user, company } = useSelector((s: RootState) => s.auth);
  const [unread, setUnread] = useState(0);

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

  const logoUrl = company?.logo
    ? company.logo.startsWith('http') ? company.logo : `https://milikproperty.com${company.logo}`
    : null;

  const visibleModules = useMemo(() => {
    const enabled: string[] = company?.modules
      ? Object.entries(company.modules).filter(([, v]) => v).map(([k]) => k)
      : [];
    return enabled.length === 0
      ? ALL_MODULES
      : ALL_MODULES.filter((m) => !m.moduleKey || enabled.includes(m.moduleKey));
  }, [company?.modules]);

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
          <View style={styles.logoBox}>
            {logoUrl
              ? <Image source={{ uri: logoUrl }} style={styles.logo} resizeMode="contain" />
              : <Text style={styles.logoInitial}>{String(company?.companyName || 'M').charAt(0).toUpperCase()}</Text>}
          </View>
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

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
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
                <Ionicons name={mod.icon as any} size={21} color="#fff" />
              </View>
              <Text style={styles.tileLabel} numberOfLines={2}>{mod.label}</Text>
              <Text style={styles.tileSub} numberOfLines={2}>{mod.subtitle}</Text>
              <View style={styles.tileFoot}>
                <Text style={styles.tileOpen}>Open</Text>
                <Ionicons name="arrow-forward" size={13} color={theme.color.accent} />
              </View>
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
  logoBox: { width: 42, height: 42, borderRadius: radius.md, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  logo:    { width: 36, height: 36 },
  logoInitial: { fontSize: 18, fontWeight: '800', color: color.primary },
  company:  { fontSize: 17, fontWeight: '800', color: '#fff', letterSpacing: -0.2 },
  greeting: { fontSize: 12.5, color: 'rgba(255,255,255,0.72)', marginTop: 1, fontWeight: '500' },
  bell:     { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  badge:    { position: 'absolute', top: 3, right: 1, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: radius.sm, backgroundColor: color.accent, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: color.primary },
  badgeTxt: { fontSize: 9.5, fontWeight: '800', color: '#fff' },

  scroll:       { padding: space.lg, paddingBottom: 40 },
  sectionLabel: { ...theme.type.overline, marginBottom: space.md, marginTop: space.xs },
  grid:         { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: space.md },
  tile: {
    width: '48%', minHeight: 150, padding: space.lg, gap: 4,
    backgroundColor: color.surface, borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth, borderColor: color.border,
  },
  tilePressed: { backgroundColor: color.pressed, borderColor: '#C9DDD3' },
  tileIcon:  { width: 40, height: 40, borderRadius: radius.md, backgroundColor: color.primary, alignItems: 'center', justifyContent: 'center', marginBottom: space.sm },
  tileLabel: { fontSize: 15, fontWeight: '700', color: color.text, lineHeight: 20 },
  tileSub:   { fontSize: 11.5, color: color.textMuted, lineHeight: 16 },
  tileFoot:  { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 'auto', paddingTop: space.sm },
  tileOpen:  { fontSize: 12, fontWeight: '700', color: color.accent },
});

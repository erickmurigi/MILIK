import { useCallback, useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { Colors } from '../../../../constants/colors';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import ListErrorState from '../../../../components/ui/ListErrorState';
import { fmtMoney, apiError } from '../../../../utils/pmsFormat';

type LandlordRef = {
  isPrimary?:  boolean;
  name?:       string;
  landlordId?: { landlordName?: string; firstName?: string; lastName?: string; email?: string } | string | null;
};

type PropertyDetail = {
  _id:            string;
  propertyName:   string;
  propertyCode?:  string;
  propertyType?:  string;
  status?:        string;
  address?:       string;
  townCityState?: string;
  zoneRegion?:    string;
  lrNumber?:      string;
  specification?: string;
  numberOfFloors?: number;
  landlords?:     LandlordRef[];
  totalUnits?:    number;
  occupiedUnits?: number;
  vacantUnits?:   number;
};

type Unit = {
  _id:         string;
  unitNumber:  string;
  unitType?:   string;
  rent:        number;
  status?:     string;
};

type Summary = { invoiced: number; collected: number; arrears: number; tenantCount: number };

const STATUS_COLORS: Record<string, { bg: string; text: string }> = {
  active:      { bg: Colors.successLight, text: Colors.success },
  maintenance: { bg: Colors.warningLight, text: Colors.warning },
  closed:      { bg: Colors.dangerLight,  text: Colors.danger },
  archived:    { bg: Colors.borderLight,  text: Colors.textMuted },
};

const UNIT_STATUS_COLORS: Record<string, { bg: string; text: string }> = {
  vacant:         { bg: Colors.warningLight, text: Colors.warning },
  occupied:       { bg: Colors.successLight, text: Colors.success },
  owner_occupied: { bg: Colors.primaryFaded, text: Colors.primary },
  maintenance:    { bg: Colors.dangerLight,  text: Colors.danger },
  reserved:       { bg: Colors.borderLight,  text: Colors.textMuted },
  archived:       { bg: Colors.borderLight,  text: Colors.textMuted },
};

const landlordLine = (list?: LandlordRef[]) => {
  if (!list?.length) return '';
  return list
    .map((l) => {
      const ref = l.landlordId && typeof l.landlordId === 'object' ? l.landlordId : null;
      return l.name || ref?.landlordName || [ref?.firstName, ref?.lastName].filter(Boolean).join(' ') || '';
    })
    .filter(Boolean)
    .join(', ');
};

const UNIT_LIMIT = 50;

export default function PropertyDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();

  const [property,   setProperty]   = useState<PropertyDetail | null>(null);
  const [units,       setUnits]       = useState<Unit[]>([]);
  const [unitsTotal,  setUnitsTotal]  = useState(0);
  const [summary,    setSummary]    = useState<Summary | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);

  const load = useCallback(async () => {
    const [propRes, unitsRes, summaryRes] = await Promise.allSettled([
      api.get(`/properties/${id}`),
      api.get(`/properties/units/${id}`, { params: { limit: UNIT_LIMIT } }),
      api.get(`/properties/collection-summary/${id}`),
    ]);

    if (propRes.status === 'fulfilled') {
      setProperty((propRes.value.data?.data ?? propRes.value.data) as PropertyDetail);
      setError(null);
    } else {
      setError(apiError(propRes.reason, 'Could not load this property.'));
    }
    if (unitsRes.status === 'fulfilled') {
      setUnits(unitsRes.value.data?.data ?? []);
      setUnitsTotal(Number(unitsRes.value.data?.total ?? 0));
    }
    if (summaryRes.status === 'fulfilled') {
      setSummary(summaryRes.value.data?.data ?? null);
    }
    setLoading(false);
    setRefreshing(false);
  }, [id]);

  useEffect(() => { load(); }, [load]);

  if (loading) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <Stack.Screen options={{ title: 'Property' }} />
        <MilikLoader fullscreen />
      </SafeAreaView>
    );
  }

  if (!property) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <Stack.Screen options={{ title: 'Property' }} />
        <ListErrorState message={error ?? 'Property not found'} onRetry={() => { setLoading(true); load(); }} />
      </SafeAreaView>
    );
  }

  const sc       = STATUS_COLORS[property.status ?? 'active'] ?? STATUS_COLORS.active;
  const owner    = landlordLine(property.landlords);
  const loc      = [property.address, property.townCityState].filter(Boolean).join(', ');
  const total    = property.totalUnits ?? unitsTotal;
  const occupied = property.occupiedUnits ?? 0;
  const vacant   = property.vacantUnits ?? Math.max(0, total - occupied);

  const detailRows = [
    { label: 'LR Number',     value: property.lrNumber || '—' },
    { label: 'Type',          value: property.propertyType || '—' },
    { label: 'Specification', value: property.specification || '—' },
    { label: 'Zone / Region', value: property.zoneRegion || '—' },
    { label: 'Floors',        value: property.numberOfFloors ? String(property.numberOfFloors) : '—' },
    { label: 'Landlord(s)',   value: owner || '—' },
  ];

  return (
    <>
      <Stack.Screen options={{ title: property.propertyName }} />
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={Colors.primary} />}
        >
          {/* Hero */}
          <View style={styles.heroCard}>
            <View style={styles.heroIconWrap}>
              <Ionicons name="business" size={28} color={Colors.white} />
            </View>
            <Text style={styles.heroName}>{property.propertyName}</Text>
            {property.propertyCode ? <Text style={styles.heroCode}>{property.propertyCode}</Text> : null}
            {loc ? (
              <View style={styles.heroLocRow}>
                <Ionicons name="location-outline" size={13} color="rgba(255,255,255,0.7)" />
                <Text style={styles.heroLoc} numberOfLines={1}>{loc}</Text>
              </View>
            ) : null}
            <View style={[styles.badge, { backgroundColor: 'rgba(255,255,255,0.15)' }]}>
              <Text style={[styles.badgeText, { color: Colors.white }]}>
                {(property.status ?? 'active').toUpperCase()}
              </Text>
            </View>

            <TouchableOpacity
              style={styles.tenantsBtn}
              onPress={() => router.push({ pathname: '/pms/tenants' as any, params: { property: property._id, propertyName: property.propertyName } })}
            >
              <Ionicons name="people-outline" size={15} color="rgba(255,255,255,0.85)" />
              <Text style={styles.tenantsBtnLabel}>View Tenants</Text>
              <Ionicons name="chevron-forward" size={13} color="rgba(255,255,255,0.5)" />
            </TouchableOpacity>
          </View>

          {/* Unit occupancy */}
          {total > 0 ? (
            <View style={styles.statsCard}>
              <View style={styles.stat}>
                <Text style={styles.statValue}>{total}</Text>
                <Text style={styles.statLabel}>Units</Text>
              </View>
              <View style={[styles.stat, styles.statBorder]}>
                <Text style={[styles.statValue, { color: Colors.success }]}>{occupied}</Text>
                <Text style={styles.statLabel}>Occupied</Text>
              </View>
              <View style={styles.stat}>
                <Text style={[styles.statValue, { color: vacant > 0 ? Colors.warning : Colors.textMuted }]}>{vacant}</Text>
                <Text style={styles.statLabel}>Vacant</Text>
              </View>
            </View>
          ) : null}

          {/* Collection summary (this month) */}
          {summary ? (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>THIS MONTH</Text>
              <View style={styles.summaryCard}>
                <View style={styles.summaryItem}>
                  <Text style={styles.summaryItemLabel}>INVOICED</Text>
                  <Text style={[styles.summaryItemValue, { color: Colors.text }]}>{fmtMoney(summary.invoiced)}</Text>
                </View>
                <View style={[styles.summaryItem, styles.summaryBorder]}>
                  <Text style={styles.summaryItemLabel}>COLLECTED</Text>
                  <Text style={[styles.summaryItemValue, { color: Colors.success }]}>{fmtMoney(summary.collected)}</Text>
                </View>
                <View style={styles.summaryItem}>
                  <Text style={styles.summaryItemLabel}>ARREARS</Text>
                  <Text style={[styles.summaryItemValue, { color: summary.arrears > 0.009 ? Colors.danger : Colors.textMuted }]}>
                    {fmtMoney(summary.arrears)}
                  </Text>
                </View>
              </View>
            </View>
          ) : null}

          {/* Details */}
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>DETAILS</Text>
            <View style={styles.detailCard}>
              {detailRows.map((row, i, arr) => (
                <View key={row.label} style={[styles.detailRow, i === arr.length - 1 && styles.detailRowLast]}>
                  <Text style={styles.detailLabel}>{row.label}</Text>
                  <Text style={styles.detailValue} numberOfLines={2}>{row.value}</Text>
                </View>
              ))}
            </View>
          </View>

          {/* Units */}
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionLabel}>UNITS{unitsTotal ? ` (${unitsTotal})` : ''}</Text>
            </View>
            {units.length === 0 ? (
              <Text style={styles.emptyText}>No units recorded for this property</Text>
            ) : (
              <View style={styles.listCard}>
                {units.map((u, i, arr) => {
                  const usc = UNIT_STATUS_COLORS[u.status ?? 'vacant'] ?? UNIT_STATUS_COLORS.vacant;
                  return (
                    <View key={u._id} style={[styles.unitRow, i === arr.length - 1 && styles.unitRowLast]}>
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={styles.unitNumber}>Unit {u.unitNumber}</Text>
                        {u.unitType ? <Text style={styles.unitType}>{u.unitType}</Text> : null}
                      </View>
                      <Text style={styles.unitRent}>KES {fmtMoney(u.rent)}</Text>
                      <View style={[styles.unitBadge, { backgroundColor: usc.bg }]}>
                        <Text style={[styles.unitBadgeText, { color: usc.text }]}>
                          {(u.status ?? 'vacant').replace('_', ' ').toUpperCase()}
                        </Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            )}
            {unitsTotal > units.length ? (
              <Text style={styles.moreUnitsText}>+{unitsTotal - units.length} more units</Text>
            ) : null}
          </View>
        </ScrollView>
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  safe:   { flex: 1, backgroundColor: Colors.background },
  scroll: { padding: 16, paddingBottom: 48, gap: 16 },

  heroCard: {
    backgroundColor: Colors.primary, borderRadius: 20,
    padding: 24, alignItems: 'center', gap: 6,
  },
  heroIconWrap: {
    width: 56, height: 56, borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.15)',
    alignItems: 'center', justifyContent: 'center', marginBottom: 6,
  },
  heroName: { fontSize: 19, fontWeight: '800', color: Colors.white, textAlign: 'center' },
  heroCode: { fontSize: 12, color: 'rgba(255,255,255,0.6)' },
  heroLocRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 },
  heroLoc:    { fontSize: 13, color: 'rgba(255,255,255,0.75)' },

  badge:     { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, marginTop: 8 },
  badgeText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.4 },

  tenantsBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    marginTop: 14, paddingVertical: 10, paddingHorizontal: 16,
    backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 10,
    alignSelf: 'stretch', justifyContent: 'center',
  },
  tenantsBtnLabel: { fontSize: 13, fontWeight: '600', color: 'rgba(255,255,255,0.9)' },

  statsCard: {
    flexDirection: 'row', backgroundColor: Colors.white,
    borderRadius: 16, borderWidth: 1, borderColor: Colors.border, padding: 16,
  },
  stat:       { flex: 1, alignItems: 'center', gap: 2 },
  statBorder: { borderLeftWidth: 1, borderRightWidth: 1, borderColor: Colors.border },
  statValue:  { fontSize: 18, fontWeight: '900', color: Colors.text },
  statLabel:  { fontSize: 10, color: Colors.textMuted, fontWeight: '600' },

  section:       { gap: 8 },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sectionLabel:  { fontSize: 11, fontWeight: '700', letterSpacing: 1.1, color: Colors.textMuted },
  emptyText:     { fontSize: 13, color: Colors.textMuted, textAlign: 'center', paddingVertical: 12 },

  summaryCard: {
    flexDirection: 'row', backgroundColor: Colors.white,
    borderRadius: 14, borderWidth: 1, borderColor: Colors.border, padding: 16,
  },
  summaryItem:      { flex: 1, alignItems: 'center', gap: 4 },
  summaryBorder:    { borderLeftWidth: 1, borderRightWidth: 1, borderColor: Colors.border },
  summaryItemLabel: { fontSize: 9, fontWeight: '700', letterSpacing: 0.8, color: Colors.textMuted },
  summaryItemValue: { fontSize: 13, fontWeight: '800' },

  detailCard: {
    backgroundColor: Colors.white, borderRadius: 14,
    borderWidth: 1, borderColor: Colors.border, overflow: 'hidden',
  },
  detailRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start',
    paddingHorizontal: 16, paddingVertical: 13,
    borderBottomWidth: 1, borderBottomColor: Colors.border, gap: 12,
  },
  detailRowLast: { borderBottomWidth: 0 },
  detailLabel:   { fontSize: 13, color: Colors.textMuted, fontWeight: '500' },
  detailValue:   { flex: 1, fontSize: 13, color: Colors.text, fontWeight: '600', textAlign: 'right' },

  listCard: {
    backgroundColor: Colors.white, borderRadius: 14,
    borderWidth: 1, borderColor: Colors.border, overflow: 'hidden',
  },
  unitRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 16, paddingVertical: 13,
    borderBottomWidth: 1, borderBottomColor: Colors.border,
  },
  unitRowLast:  { borderBottomWidth: 0 },
  unitNumber:   { fontSize: 13, fontWeight: '700', color: Colors.text },
  unitType:     { fontSize: 11, color: Colors.textMuted },
  unitRent:     { fontSize: 13, fontWeight: '700', color: Colors.text },
  unitBadge:    { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  unitBadgeText:{ fontSize: 9, fontWeight: '800', letterSpacing: 0.3 },

  moreUnitsText: { fontSize: 12, color: Colors.textMuted, textAlign: 'center', paddingTop: 8 },
});

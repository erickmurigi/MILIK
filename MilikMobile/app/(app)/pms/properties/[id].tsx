import { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, Pressable } from 'react-native';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SummaryHeader, Section, KeyValue, ListRow, RowSeparator, ActionBar, Button, ErrorState, theme, tones,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { fmtMoney, apiError } from '../../../../utils/pmsFormat';
import { useTerms } from '../../../../utils/terms';
import { hasCompanyPermission } from '../../../../utils/permissions';
import { useSelector } from 'react-redux';
import type { RootState } from '../../../../redux/store';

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

const STATUS_TONE: Record<string, Tone> = {
  active:      'success',
  maintenance: 'warning',
  closed:      'danger',
  archived:    'neutral',
};

const UNIT_STATUS_TONE: Record<string, Tone> = {
  vacant:         'warning',
  occupied:       'success',
  owner_occupied: 'brand',
  maintenance:    'danger',
  reserved:       'neutral',
  archived:       'neutral',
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
  const T = useTerms();
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user, company } = useSelector((st: RootState) => st.auth);
  const canUnits = hasCompanyPermission(user, company, 'units', 'view', 'propertyManagement');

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
      <Screen>
        <Stack.Screen options={{ title: T.property }} />
        <MilikLoader fullscreen />
      </Screen>
    );
  }

  if (!property) {
    return (
      <Screen>
        <Stack.Screen options={{ title: T.property }} />
        <ErrorState message={error ?? `${T.property} not found`} onRetry={() => { setLoading(true); load(); }} />
      </Screen>
    );
  }

  const openUnits = (status?: string) => router.push({
    pathname: '/pms/units' as any,
    params: { property: property._id, propertyName: property.propertyName, ...(status ? { status } : {}) },
  });

  const owner    = landlordLine(property.landlords);
  const loc      = [property.address, property.townCityState].filter(Boolean).join(', ');
  const total    = property.totalUnits ?? unitsTotal;
  const occupied = property.occupiedUnits ?? 0;
  const vacant   = property.vacantUnits ?? Math.max(0, total - occupied);

  const detailRows = [
    { label: 'LR number',     value: property.lrNumber || '—' },
    { label: 'Type',          value: property.propertyType || '—' },
    { label: 'Specification', value: property.specification || '—' },
    { label: 'Zone / region', value: property.zoneRegion || '—' },
    { label: 'Floors',        value: property.numberOfFloors ? String(property.numberOfFloors) : '—' },
    { label: `${T.landlord}(s)`,   value: owner || '—' },
  ];

  return (
    <>
      <Stack.Screen options={{ title: property.propertyName }} />
      <Screen>
        <ScrollView
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={theme.color.primary} />}
        >
          <SummaryHeader
            overline={property.propertyCode}
            title={property.propertyName}
            subtitle={loc || undefined}
            status={property.status ?? 'active'}
            statusTone={STATUS_TONE[property.status ?? 'active'] ?? 'success'}
            meta={[
              { icon: 'business-outline', text: property.propertyType },
              { icon: 'person-outline', text: owner },
            ]}
          />

          {/* Unit occupancy */}
          {total > 0 ? (
            <Section title="Occupancy">
              <View style={styles.statsGrid}>
                {[
                  { label: T.units, value: total, color: theme.color.text, status: undefined },
                  { label: 'Occupied', value: occupied, color: theme.color.text, status: 'occupied' },
                  { label: 'Vacant', value: vacant, color: vacant > 0 ? tones.warning.fg : theme.color.textMuted, status: 'vacant' },
                ].map((st, i) => (
                  <Pressable
                    key={st.label}
                    disabled={!canUnits}
                    onPress={() => openUnits(st.status)}
                    accessibilityRole={canUnits ? 'button' : undefined}
                    style={({ pressed }) => [styles.statCell, i > 0 && styles.statCellBorder, pressed && { opacity: 0.6 }]}
                  >
                    <Text style={[styles.statValue, { color: st.color }]}>{st.value}</Text>
                    <Text style={styles.statLabel}>{st.label}</Text>
                  </Pressable>
                ))}
              </View>
            </Section>
          ) : null}

          {/* Collection summary (this month) */}
          {summary ? (
            <Section title="This month">
              <KeyValue label="Invoiced" value={`KES ${fmtMoney(summary.invoiced)}`} />
              <KeyValue label="Collected" value={`KES ${fmtMoney(summary.collected)}`} tone="success" />
              <KeyValue label="Arrears" value={`KES ${fmtMoney(summary.arrears)}`} tone={summary.arrears > 0.009 ? 'danger' : undefined} strong last />
            </Section>
          ) : null}

          <Section title="Details">
            {detailRows.map((row, i, arr) => (
              <KeyValue key={row.label} label={row.label} value={row.value} last={i === arr.length - 1} />
            ))}
          </Section>

          <Section title={`${T.units}${unitsTotal ? ` · ${unitsTotal}` : ''}`} padded={false}>
            {units.length === 0 ? (
              <Text style={styles.emptyText}>No units recorded for this property</Text>
            ) : units.map((u, i) => (
              <View key={u._id}>
                {i > 0 ? <RowSeparator /> : null}
                <ListRow
                  title={`${T.unit} ${u.unitNumber}`}
                  subtitle={u.unitType || null}
                  amount={`KES ${fmtMoney(u.rent)}`}
                  status={u.status ?? 'vacant'}
                  statusTone={UNIT_STATUS_TONE[u.status ?? 'vacant'] ?? 'warning'}
                  onPress={canUnits ? () => router.push(`/pms/units/${u._id}` as any) : undefined}
                />
              </View>
            ))}
            {unitsTotal > units.length ? (
              <Pressable disabled={!canUnits} onPress={() => openUnits()} accessibilityRole={canUnits ? 'button' : undefined}>
                <Text style={[styles.moreUnitsText, canUnits && styles.moreUnitsLink]}>
                  +{unitsTotal - units.length} more {T.units.toLowerCase()}{canUnits ? ' · View all' : ''}
                </Text>
              </Pressable>
            ) : null}
          </Section>
        </ScrollView>

        <ActionBar>
          {canUnits ? (
            <Button title={`View ${T.units.toLowerCase()}`} icon="grid-outline" variant="outline" flex onPress={() => openUnits()} />
          ) : null}
          <Button
            title={`View ${T.tenants.toLowerCase()}`}
            icon="people-outline"
            flex
            onPress={() => router.push({ pathname: '/pms/tenants' as any, params: { property: property._id, propertyName: property.propertyName } })}
          />
        </ActionBar>
      </Screen>
    </>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll: { padding: space.lg, paddingBottom: space.xxl, gap: space.md },

  statsGrid:      { flexDirection: 'row', paddingVertical: space.md },
  statCell:       { flex: 1, alignItems: 'center', gap: 2 },
  statCellBorder: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: color.border },
  statValue:      { fontSize: 18, fontWeight: '800', fontVariant: ['tabular-nums'] },
  statLabel:      { fontSize: 11.5, color: color.textMuted },

  emptyText:     { fontSize: 13, color: color.textMuted, textAlign: 'center', paddingVertical: space.xl },
  moreUnitsLink: { color: color.primary, fontWeight: '700' },
  moreUnitsText: { fontSize: 12, color: color.textMuted, textAlign: 'center', paddingVertical: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
});

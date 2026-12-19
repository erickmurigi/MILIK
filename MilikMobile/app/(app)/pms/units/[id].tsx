import { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { useSelector } from 'react-redux';
import api from '../../../../services/api';
import type { RootState } from '../../../../redux/store';
import MilikLoader from '../../../../components/ui/MilikLoader';
import {
  Screen, SummaryHeader, Section, KeyValue, ListRow, RowSeparator, ErrorState, theme, toneForStatus, humanizeStatus,
} from '../../../../components/milik';
import { fmtKES, fmtDate, fmtNumber, apiError } from '../../../../utils/pmsFormat';
import { useTerms, lower } from '../../../../utils/terms';
import { hasCompanyPermission } from '../../../../utils/permissions';
import { unitStatusLabel, unitStatusTone, vacantFor } from '../../../../utils/units';

type TenantRef = { _id?: string; name?: string; phone?: string; status?: string };

type UnitDetail = {
  _id:              string;
  unitNumber:       string;
  unitCode?:        string;
  unitType?:        string;
  rent?:            number;
  deposit?:         number;
  status?:          string;
  billingFrequency?: string;
  vacantSince?:     string | null;
  availableFrom?:   string | null;
  areaSqFt?:        number;
  furnished?:       string;
  bedrooms?:        number | null;
  bathrooms?:       number | null;
  parkingSpaces?:   number;
  floorNumber?:     string;
  description?:     string;
  amenities?:       string[];
  deposits?:        { _id?: string; depositType?: string; amount?: number; chargeMode?: string; refundable?: boolean }[];
  property?:        { _id?: string; propertyName?: string; propertyCode?: string; address?: string } | string | null;
  currentTenant?:   TenantRef | null;
  lastTenant?:      TenantRef | null;
  totalMonthlyAmount?: {
    rent?: number;
    utilities?: { utility?: string; utilityLabel?: string; amount?: number; isIncluded?: boolean }[];
    total?: number;
  } | null;
};

type Tenancy = TenantRef & { _id: string; moveInDate?: string; moveOutDate?: string | null };

const HISTORY_LIMIT = 10;

export default function UnitDetailScreen() {
  const T = useTerms();
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user, company } = useSelector((st: RootState) => st.auth);
  const canSeeTenants = hasCompanyPermission(user, company, 'tenants', 'view', 'propertyManagement');

  const [unit,       setUnit]       = useState<UnitDetail | null>(null);
  const [history,    setHistory]    = useState<Tenancy[] | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);

  const load = useCallback(async () => {
    // GET /tenants?unit= lists everyone whose main unit this is (current and past) — the tenancy history.
    const [unitRes, histRes] = await Promise.allSettled([
      api.get(`/units/${id}`),
      canSeeTenants ? api.get('/tenants', { params: { unit: id, limit: HISTORY_LIMIT } }) : Promise.reject(new Error('no access')),
    ]);
    if (unitRes.status === 'fulfilled') {
      setUnit(unitRes.value.data as UnitDetail);
      setError(null);
    } else {
      setError(apiError(unitRes.reason, `Could not load this ${lower(T.unit)}.`));
    }
    setHistory(histRes.status === 'fulfilled' && Array.isArray(histRes.value.data?.data) ? histRes.value.data.data : null);
    setLoading(false);
    setRefreshing(false);
  }, [id, canSeeTenants, T.unit]);

  useEffect(() => { load(); }, [load]);

  if (loading) {
    return (
      <Screen>
        <Stack.Screen options={{ title: T.unit }} />
        <MilikLoader fullscreen />
      </Screen>
    );
  }

  if (!unit) {
    return (
      <Screen>
        <Stack.Screen options={{ title: T.unit }} />
        <ErrorState message={error ?? `${T.unit} not found`} onRetry={() => { setLoading(true); load(); }} />
      </Screen>
    );
  }

  const prop      = unit.property && typeof unit.property === 'object' ? unit.property : null;
  const status    = unit.status || 'vacant';
  const tenant    = unit.currentTenant?._id ? unit.currentTenant : null;
  const vacantTxt = vacantFor(status, unit.vacantSince);
  const utilities = unit.totalMonthlyAmount?.utilities ?? [];
  const deposits  = (unit.deposits ?? []).filter(d => d.depositType);
  const openTenant = (tid?: string) => { if (tid && canSeeTenants) router.push(`/pms/tenants/${tid}` as any); };

  const details = [
    { label: 'Type',      value: unit.unitType },
    { label: 'Code',      value: unit.unitCode },
    { label: 'Floor',     value: unit.floorNumber },
    { label: 'Bedrooms',  value: unit.bedrooms != null ? String(unit.bedrooms) : '' },
    { label: 'Bathrooms', value: unit.bathrooms != null ? String(unit.bathrooms) : '' },
    { label: 'Parking',   value: unit.parkingSpaces ? String(unit.parkingSpaces) : '' },
    { label: 'Area',      value: unit.areaSqFt ? `${fmtNumber(unit.areaSqFt)} sq ft` : '' },
    { label: 'Furnishing', value: unit.furnished ? humanizeStatus(unit.furnished) : '' },
    { label: 'Billing',   value: unit.billingFrequency ? humanizeStatus(unit.billingFrequency) : '' },
    { label: 'Vacant since', value: status === 'vacant' && unit.vacantSince ? fmtDate(unit.vacantSince) : '' },
    { label: 'Available from', value: unit.availableFrom && status !== 'vacant' ? fmtDate(unit.availableFrom) : '' },
    { label: 'Amenities', value: (unit.amenities ?? []).join(', ') },
  ].filter(r => r.value);

  // The past tenancies only (the current one is shown on its own above).
  const past = (history ?? []).filter(h => h._id !== tenant?._id);
  // Without history access, still name the last occupant of an empty unit.
  const last = !tenant && !past.length && unit.lastTenant?.name ? unit.lastTenant : null;

  return (
    <>
      <Stack.Screen options={{ title: `${T.unit} ${unit.unitNumber}` }} />
      <Screen>
        <ScrollView
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={theme.color.primary} />}
        >
          <SummaryHeader
            overline={[prop?.propertyCode, unit.unitType].filter(Boolean).join(' · ') || undefined}
            title={`${T.unit} ${unit.unitNumber}`}
            subtitle={[prop?.propertyName, prop?.address].filter(Boolean).join(' · ') || undefined}
            amount={fmtKES(unit.rent)}
            amountCaption={`${T.rent} / ${unit.billingFrequency ? lower(humanizeStatus(unit.billingFrequency)) : 'month'}`}
            status={unitStatusLabel(status)}
            statusTone={unitStatusTone(status)}
            meta={[
              { icon: 'person-outline', text: tenant?.name },
              { icon: 'time-outline', text: vacantTxt },
            ]}
          />

          <Section title={`Current ${lower(T.tenant)}`} padded={false}>
            {tenant ? (
              <ListRow
                title={tenant.name || `Unnamed ${lower(T.tenant)}`}
                subtitle={tenant.phone || null}
                status={tenant.status || null}
                statusTone={toneForStatus(tenant.status)}
                onPress={canSeeTenants ? () => openTenant(tenant._id) : undefined}
                chevron={canSeeTenants}
              />
            ) : (
              <Text style={styles.emptyText}>
                {status === 'vacant' ? `No ${lower(T.tenant)} · ${vacantTxt || 'vacant'}` : `No ${lower(T.tenant)} on this ${lower(T.unit)}`}
              </Text>
            )}
          </Section>

          <Section title="Monthly charges">
            <KeyValue label={T.rent} value={fmtKES(unit.rent)} last={!utilities.length} />
            {utilities.map((u, i) => (
              <KeyValue
                key={`${u.utility}-${i}`}
                label={`${u.utilityLabel || u.utility || T.utility}${u.isIncluded ? ' (included)' : ''}`}
                value={fmtKES(u.amount)}
              />
            ))}
            {utilities.length ? (
              <KeyValue label="Total" value={fmtKES(unit.totalMonthlyAmount?.total)} strong last />
            ) : null}
          </Section>

          <Section title="Deposits">
            <KeyValue label={`${T.rent} deposit`} value={fmtKES(unit.deposit)} last={!deposits.length} />
            {deposits.map((d, i) => (
              <KeyValue
                key={d._id || `${d.depositType}-${i}`}
                label={`${d.depositType}${d.refundable === false ? ' (non-refundable)' : ''}`}
                value={d.chargeMode === 'Percentage' ? `${fmtNumber(d.amount)}%` : fmtKES(d.amount)}
                last={i === deposits.length - 1}
              />
            ))}
          </Section>

          {details.length ? (
            <Section title="Details">
              {details.map((row, i) => (
                <KeyValue key={row.label} label={row.label} value={row.value} last={i === details.length - 1} />
              ))}
            </Section>
          ) : null}

          {unit.description ? (
            <Section title="Description">
              <Text style={styles.desc}>{unit.description}</Text>
            </Section>
          ) : null}

          {past.length || last ? (
            <Section title={`Past ${lower(T.tenants)}`} padded={false}>
              {last ? (
                <ListRow
                  title={last.name || ''}
                  subtitle={[last.phone, 'Last occupant'].filter(Boolean).join(' · ')}
                  onPress={canSeeTenants ? () => openTenant(last._id) : undefined}
                />
              ) : past.map((h, i) => (
                <View key={h._id}>
                  {i > 0 ? <RowSeparator /> : null}
                  <ListRow
                    title={h.name || `Unnamed ${lower(T.tenant)}`}
                    subtitle={[
                      h.moveInDate ? fmtDate(h.moveInDate) : '',
                      h.moveOutDate ? `to ${fmtDate(h.moveOutDate)}` : '',
                      h.phone,
                    ].filter(Boolean).join(' · ') || null}
                    status={h.status || null}
                    statusTone={toneForStatus(h.status)}
                    onPress={() => openTenant(h._id)}
                  />
                </View>
              ))}
            </Section>
          ) : null}
        </ScrollView>
      </Screen>
    </>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll:    { padding: space.lg, paddingBottom: space.xxl, gap: space.md },
  emptyText: { fontSize: 13, color: color.textMuted, textAlign: 'center', paddingVertical: space.lg },
  desc:      { fontSize: 13.5, lineHeight: 19, color: color.text, paddingVertical: space.md },
});

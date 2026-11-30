import { useCallback, useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, Linking, Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { Colors } from '../../../../constants/colors';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import ListErrorState from '../../../../components/ui/ListErrorState';
import { apiError } from '../../../../utils/pmsFormat';

type Landlord = {
  _id:            string;
  landlordName:   string;
  landlordCode:   string;
  landlordType?:  string;
  status?:        string;
  email?:         string;
  phoneNumber?:   string | null;
  mobileNumber?:  string;
  postalAddress?: string;
  location?:      string;
  bankName?:      string;
  branchName?:    string;
  accountName?:   string;
  accountNumber?: string;
};

type Stats = {
  totalProperties:    number;
  activeProperties:   number;
  archivedProperties: number;
  totalUnits:         number;
  occupiedUnits:      number;
  vacantUnits:        number;
  occupancyRate:      number;
};

const STATUS_COLORS: Record<string, { bg: string; text: string }> = {
  Active:   { bg: Colors.successLight, text: Colors.success  },
  Archived: { bg: Colors.borderLight,  text: Colors.textMuted },
};

const Row = ({ icon, label, value }: { icon: keyof typeof Ionicons.glyphMap; label: string; value?: string | null }) =>
  value ? (
    <View style={styles.infoRow}>
      <Ionicons name={icon} size={16} color={Colors.textMuted} />
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue} numberOfLines={1}>{value}</Text>
    </View>
  ) : null;

export default function LandlordDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [landlord,   setLandlord]   = useState<Landlord | null>(null);
  const [stats,      setStats]      = useState<Stats | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);

  const load = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    if (mode === 'refresh') setRefreshing(true); else setLoading(true);
    try {
      const [landlordRes, statsRes] = await Promise.all([
        api.get(`/landlords/${id}`),
        api.get(`/landlords/stats/${id}`),
      ]);
      setLandlord(landlordRes.data?.data ?? null);
      setStats(statsRes.data?.data ?? null);
      setError(null);
    } catch (err) {
      setError(apiError(err, 'Could not load this landlord.'));
    } finally { setLoading(false); setRefreshing(false); }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  if (loading) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <Stack.Screen options={{ title: 'Landlord' }} />
        <MilikLoader fullscreen />
      </SafeAreaView>
    );
  }

  if (!landlord) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <Stack.Screen options={{ title: 'Landlord' }} />
        <ListErrorState message={error ?? 'Landlord not found'} onRetry={() => load()} />
      </SafeAreaView>
    );
  }

  const sc = STATUS_COLORS[landlord.status || ''] ?? STATUS_COLORS.Active;
  const hasBankDetails = !!(landlord.bankName || landlord.accountName || landlord.accountNumber);

  return (
    <>
      <Stack.Screen
        options={{
          title: landlord.landlordName || 'Landlord',
          headerRight: () => (
            <TouchableOpacity
              onPress={() => router.push(`/pms/landlords/new?editId=${id}` as any)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons name="create-outline" size={22} color={Colors.white} />
            </TouchableOpacity>
          ),
        }}
      />
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <ScrollView contentContainerStyle={styles.scroll}>

          <View style={styles.heroCard}>
            <View style={styles.heroTop}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.name}>{landlord.landlordName}</Text>
                <Text style={styles.code}>{landlord.landlordCode} · {landlord.landlordType || 'Individual'}</Text>
              </View>
              <View style={[styles.badge, { backgroundColor: sc.bg }]}>
                <Text style={[styles.badgeText, { color: sc.text }]}>{(landlord.status || 'Active').toUpperCase()}</Text>
              </View>
            </View>

            {landlord.phoneNumber ? (
              <TouchableOpacity
                style={styles.callBtn}
                onPress={() => Linking.openURL(`tel:${landlord.phoneNumber}`).catch(() => Alert.alert('Cannot call', 'This device cannot place calls.'))}
              >
                <Ionicons name="call-outline" size={14} color={Colors.primary} />
                <Text style={styles.callBtnText}>{landlord.phoneNumber}</Text>
              </TouchableOpacity>
            ) : null}
          </View>

          {stats ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>PORTFOLIO</Text>
              <View style={styles.statsGrid}>
                <View style={styles.statCell}>
                  <Text style={styles.statValue}>{stats.activeProperties}</Text>
                  <Text style={styles.statLabel}>Active Properties</Text>
                </View>
                <View style={[styles.statCell, styles.statCellBorder]}>
                  <Text style={styles.statValue}>{stats.totalUnits}</Text>
                  <Text style={styles.statLabel}>Units</Text>
                </View>
                <View style={styles.statCell}>
                  <Text style={styles.statValue}>{stats.occupancyRate}%</Text>
                  <Text style={styles.statLabel}>Occupancy</Text>
                </View>
              </View>
              {stats.archivedProperties > 0 ? (
                <Text style={styles.statFooter}>{stats.archivedProperties} archived propert{stats.archivedProperties === 1 ? 'y' : 'ies'}</Text>
              ) : null}
            </View>
          ) : null}

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>CONTACT</Text>
            <Row icon="mail-outline" label="Email" value={landlord.email && landlord.email !== '-' ? landlord.email : null} />
            <Row icon="call-outline" label="Phone" value={landlord.phoneNumber} />
            <Row icon="phone-portrait-outline" label="M-Pesa" value={landlord.mobileNumber} />
            <Row icon="location-outline" label="Location" value={landlord.location} />
            <Row icon="mail-open-outline" label="Postal" value={landlord.postalAddress} />
          </View>

          {hasBankDetails ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>BANK DETAILS</Text>
              <Row icon="business-outline" label="Bank" value={landlord.bankName} />
              <Row icon="git-branch-outline" label="Branch" value={landlord.branchName} />
              <Row icon="person-outline" label="Account Name" value={landlord.accountName} />
              <Row icon="card-outline" label="Account No." value={landlord.accountNumber} />
            </View>
          ) : null}

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>FINANCIALS</Text>
            <TouchableOpacity
              style={styles.linkRow}
              activeOpacity={0.7}
              onPress={() => router.push(`/pms/landlords/receipts?landlord=${id}&landlordName=${encodeURIComponent(landlord.landlordName || '')}` as any)}
            >
              <Ionicons name="cash-outline" size={16} color={Colors.primary} />
              <Text style={styles.linkRowText}>Receipts</Text>
              <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.linkRow}
              activeOpacity={0.7}
              onPress={() => router.push(`/pms/landlords/statements?landlordId=${id}&landlordName=${encodeURIComponent(landlord.landlordName || '')}` as any)}
            >
              <Ionicons name="document-text-outline" size={16} color={Colors.primary} />
              <Text style={styles.linkRowText}>Statements</Text>
              <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} />
            </TouchableOpacity>
          </View>

          {/* Read-only visibility only — see the Landlord Module plan's Phase 5 note on why
              create/disburse/run/recover/reverse stay web-only for these two features. */}
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>ADVANCES &amp; STANDING ORDERS</Text>
            <TouchableOpacity
              style={styles.linkRow}
              activeOpacity={0.7}
              onPress={() => router.push(`/pms/landlords/advancements?landlord=${id}` as any)}
            >
              <Ionicons name="trending-up-outline" size={16} color={Colors.primary} />
              <Text style={styles.linkRowText}>Advancements</Text>
              <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.linkRow}
              activeOpacity={0.7}
              onPress={() => router.push(`/pms/landlords/standing-orders?landlord=${id}` as any)}
            >
              <Ionicons name="repeat-outline" size={16} color={Colors.primary} />
              <Text style={styles.linkRowText}>Standing Orders</Text>
              <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} />
            </TouchableOpacity>
          </View>
        </ScrollView>
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  safe:   { flex: 1, backgroundColor: Colors.background },
  scroll: { padding: 16, gap: 16, paddingBottom: 40 },

  heroCard: {
    backgroundColor: Colors.white, borderRadius: 18,
    borderWidth: 1, borderColor: Colors.border,
    padding: 16, gap: 10,
  },
  heroTop: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  name:    { fontSize: 17, fontWeight: '800', color: Colors.text },
  code:    { fontSize: 12, color: Colors.textMuted, marginTop: 2 },
  badge:   { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  badgeText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.4 },

  callBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start',
    paddingHorizontal: 10, paddingVertical: 6,
    borderRadius: 8, borderWidth: 1, borderColor: Colors.primary,
  },
  callBtnText: { fontSize: 13, fontWeight: '700', color: Colors.primary },

  section: {
    backgroundColor: Colors.white, borderRadius: 14,
    borderWidth: 1, borderColor: Colors.border, padding: 16, gap: 10,
  },
  sectionTitle: { fontSize: 10, fontWeight: '700', letterSpacing: 1, color: Colors.textMuted },

  statsGrid: { flexDirection: 'row' },
  statCell:  { flex: 1, alignItems: 'center', gap: 2, paddingVertical: 4 },
  statCellBorder: { borderLeftWidth: 1, borderRightWidth: 1, borderColor: Colors.borderLight },
  statValue: { fontSize: 18, fontWeight: '900', color: Colors.text },
  statLabel: { fontSize: 11, color: Colors.textMuted, textAlign: 'center' },
  statFooter: { fontSize: 11, color: Colors.textMuted, textAlign: 'center' },

  infoRow:   { flexDirection: 'row', alignItems: 'center', gap: 8 },
  infoLabel: { fontSize: 13, color: Colors.textSecondary, width: 90 },
  infoValue: { fontSize: 13, fontWeight: '600', color: Colors.text, flex: 1 },

  linkRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: Colors.borderLight,
  },
  linkRowText: { flex: 1, fontSize: 13, fontWeight: '600', color: Colors.text },
});

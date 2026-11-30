import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { SBG, SC } from '../../../../utils/sales';

type Icon = React.ComponentProps<typeof Ionicons>['name'];

const REPORTS: { label: string; sub: string; icon: Icon; color: string; route: string }[] = [
  { label: 'Sales Register', sub: 'Monthly listings, offers, deals & revenue', icon: 'calendar-outline', color: SC, route: '/sales/reports/sales' },
  { label: 'Cash Flow Forecast', sub: 'Expected instalments by due date', icon: 'trending-up-outline', color: '#1D4ED8', route: '/sales/reports/cash-flow' },
  { label: 'Conversion Funnel', sub: 'Leads → Offers → Deals → Closed', icon: 'filter-outline', color: '#7C3AED', route: '/sales/reports/funnel' },
  { label: 'Deposits Pending', sub: 'Deposit-only deals still confirming', icon: 'hourglass-outline', color: '#D97706', route: '/sales/reports/deposits-pending' },
  { label: 'Commission Receivable', sub: 'What programmes/payers still owe', icon: 'cash-outline', color: '#DC2626', route: '/sales/reports/commission-receivable' },
  { label: 'Earned vs Received', sub: 'Agency commission accrued vs collected', icon: 'swap-vertical-outline', color: '#065F46', route: '/sales/reports/commission-earned-vs-received' },
];

export default function SaleReportsHub() {
  const router = useRouter();
  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        {REPORTS.map(r => (
          <TouchableOpacity key={r.route} style={styles.card} activeOpacity={0.75} onPress={() => router.push(r.route as any)}>
            <View style={[styles.icon, { backgroundColor: r.color + '15' }]}>
              <Ionicons name={r.icon} size={22} color={r.color} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>{r.label}</Text>
              <Text style={styles.sub}>{r.sub}</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color="#CBD5E1" />
          </TouchableOpacity>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: SBG },
  scroll: { padding: 16, gap: 10, paddingBottom: 40 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 14 },
  icon: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  sub: { fontSize: 11, color: '#94A3B8', marginTop: 2 },
});

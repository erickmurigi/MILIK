import { ScrollView, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { Screen, Section, ListRow, RowSeparator, theme } from '../../../../components/milik';

type Icon = React.ComponentProps<typeof Ionicons>['name'];

const REPORTS: { label: string; sub: string; icon: Icon; route: string }[] = [
  { label: 'Sales register', sub: 'Monthly listings, offers, deals and revenue', icon: 'calendar-outline', route: '/sales/reports/sales' },
  { label: 'Cash flow forecast', sub: 'Expected instalments by due date', icon: 'trending-up-outline', route: '/sales/reports/cash-flow' },
  { label: 'Conversion funnel', sub: 'Leads → offers → deals → closed', icon: 'filter-outline', route: '/sales/reports/funnel' },
  { label: 'Deposits pending', sub: 'Deposit-only deals still confirming', icon: 'hourglass-outline', route: '/sales/reports/deposits-pending' },
  { label: 'Commission receivable', sub: 'What programmes and payers still owe', icon: 'cash-outline', route: '/sales/reports/commission-receivable' },
  { label: 'Earned vs received', sub: 'Agency commission accrued vs collected', icon: 'swap-vertical-outline', route: '/sales/reports/commission-earned-vs-received' },
];

export default function SaleReportsHub() {
  const router = useRouter();
  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.scroll}>
        <Section title="Reports" padded={false}>
          {REPORTS.map((r, i) => (
            <ListRowWithSep key={r.route} first={i === 0}>
              <ListRow leadingIcon={r.icon} title={r.label} subtitle={r.sub} chevron onPress={() => router.push(r.route as any)} />
            </ListRowWithSep>
          ))}
        </Section>
      </ScrollView>
    </Screen>
  );
}

function ListRowWithSep({ first, children }: { first: boolean; children: React.ReactNode }) {
  return <>{first ? null : <RowSeparator />}{children}</>;
}

const styles = StyleSheet.create({
  scroll: { padding: theme.space.lg, paddingBottom: theme.space.xxl },
});

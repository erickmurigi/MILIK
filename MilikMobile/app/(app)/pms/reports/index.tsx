import { useMemo } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useSelector } from 'react-redux';
import type { RootState } from '../../../../redux/store';
import { Screen, Section, ListRow, RowSeparator, Notice, theme } from '../../../../components/milik';
import { hasCompanyPermission } from '../../../../utils/permissions';
import { useTerms } from '../../../../utils/terms';

type Icon = React.ComponentProps<typeof Ionicons>['name'];
type Report = { label: string; sub: string; icon: Icon; route: string; resource: 'pmReports' | 'agedAnalysis' };

// Same permission resources as the web report routes (App.jsx: pmReports / agedAnalysis).
const reportsFor = (T: ReturnType<typeof useTerms>): Report[] => [
  { label: 'Rent collection',        sub: `Receipts collected, by ${T.property.toLowerCase()}`,icon: 'cash-outline',        route: '/pms/reports/rental-collection', resource: 'pmReports' },
  { label: 'Paid & balance',         sub: `What each ${T.tenant.toLowerCase()} paid and still owes`, icon: 'wallet-outline',   route: '/pms/reports/paid-balance',      resource: 'pmReports' },
  { label: 'Delinquency',            sub: 'Arrears by age',                                      icon: 'alert-circle-outline', route: '/pms/delinquency',               resource: 'agedAnalysis' },
  { label: `${T.property} income`,   sub: `Income summary per ${T.property.toLowerCase()}`,     icon: 'business-outline',    route: '/pms/reports/property-income',   resource: 'pmReports' },
  { label: 'Vacancy',                sub: 'Vacant units by zone',                                icon: 'key-outline',         route: '/pms/reports/vacancy',           resource: 'pmReports' },
];

export default function PmsReportsHub() {
  const T = useTerms();
  const router = useRouter();
  const { user, company } = useSelector((st: RootState) => st.auth);
  const reports = useMemo(
    () => reportsFor(T).filter((r) => hasCompanyPermission(user, company, r.resource, 'view', 'propertyManagement')),
    [T, user, company],
  );

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.scroll}>
        {reports.length === 0 ? (
          <Notice tone="warning" text="You do not have access to property reports." />
        ) : (
          <Section title="Reports" padded={false}>
            {reports.map((r, i) => (
              <ListRowWithSep key={r.route} first={i === 0}>
                <ListRow leadingIcon={r.icon} title={r.label} subtitle={r.sub} chevron onPress={() => router.push(r.route as any)} />
              </ListRowWithSep>
            ))}
          </Section>
        )}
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

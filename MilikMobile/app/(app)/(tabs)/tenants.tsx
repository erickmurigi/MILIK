import { ReactNode, useState } from 'react';
import { View, Text, StyleSheet, StatusBar } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SearchBar, EmptyState, theme } from '../../../components/milik';

/** Green identity band used as the header of a top-level tab (local; candidate for the shared kit). */
function TabHeader({ title, right }: { title: string; right?: ReactNode }) {
  return (
    <SafeAreaView edges={['top']} style={styles.band}>
      <StatusBar barStyle="light-content" backgroundColor={theme.color.primary} />
      <View style={styles.bandRow}>
        <Text style={styles.bandTitle} numberOfLines={1}>{title}</Text>
        {right}
      </View>
    </SafeAreaView>
  );
}

export default function TenantsScreen() {
  const [query, setQuery] = useState('');

  return (
    <View style={styles.safe}>
      <TabHeader title="Tenants" />
      <SearchBar value={query} onChangeText={setQuery} placeholder="Tenants, units, properties" />
      <EmptyState icon="people-outline" title="Search for a tenant" message="Type a name, phone number, or unit number above." />
    </View>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.background },
  band:      { backgroundColor: color.primary },
  bandRow:   { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.lg, minHeight: 56 },
  bandTitle: { flex: 1, fontSize: 20, fontWeight: '800', color: '#fff', letterSpacing: -0.2 },
});

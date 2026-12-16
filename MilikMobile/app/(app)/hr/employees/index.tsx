import { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, FlatList, RefreshControl } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import MilikLoader from '../../../../components/ui/MilikLoader';
import DropdownFilter from '../../../../components/ui/DropdownFilter';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, FilterTabs, ListRow, RowSeparator, EmptyState, ErrorState, LoadingFooter, listStyles, theme,
  longList,
} from '../../../../components/milik';
import { useDebounced, usePmsList } from '../../../../hooks/usePmsList';
import { fmtDate } from '../../../../utils/pmsFormat';
import {
  EMPLOYEE_STATUSES, EMPLOYEE_STATUS_TONE, EMPLOYMENT_TYPES, employeesOf, personName, refLabel, type HrEmployee,
} from '../../../../utils/hr';

const parse = (data: any) => employeesOf(data);

export default function EmployeesScreen() {
  const router = useRouter();
  const routeParams = useLocalSearchParams<{ status?: string }>();
  const initialStatus = (EMPLOYEE_STATUSES as readonly string[]).includes(String(routeParams.status)) ? String(routeParams.status) : '';

  const [statusFilter, setStatusFilter] = useState(initialStatus);   // '' = every status, like the web list
  const [typeFilter,   setTypeFilter]   = useState('');
  const [search,       setSearch]       = useState('');
  const debouncedSearch = useDebounced(search.trim(), 400);

  const listParams = useMemo(() => ({
    status:         statusFilter || undefined,
    employmentType: typeFilter || undefined,
    search:         debouncedSearch || undefined,
  }), [statusFilter, typeFilter, debouncedSearch]);

  const list = usePmsList<HrEmployee>({ path: '/hr/employees', params: listParams, limit: 30, parse });
  const filtered = !!(statusFilter || typeFilter || debouncedSearch);

  const renderItem = useCallback(({ item }: { item: HrEmployee }) => {
    const dept  = refLabel(item.department);
    const desig = refLabel(item.designation);
    return (
      <ListRow
        overline={item.employeeNumber}
        title={desig ? `${personName(item)} · ${desig}` : personName(item)}
        subtitle={[dept, item.employmentType].filter(Boolean).join(' · ') || null}
        meta={item.dateJoined ? `Joined ${fmtDate(item.dateJoined)}` : null}
        status={item.status}
        statusLabel={item.status}
        statusTone={EMPLOYEE_STATUS_TONE[item.status] ?? 'neutral'}
        onPress={() => router.push(`/hr/employees/${item._id}` as any)}
      />
    );
  }, [router]);

  const statusTabs = [{ key: '', label: 'All' }, ...EMPLOYEE_STATUSES.map(s => ({ key: s as string, label: s as string }))];
  const typeOptions = [{ key: '', label: 'Any type' }, ...EMPLOYMENT_TYPES.map(s => ({ key: s as string, label: s as string }))];

  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Name, number, phone, department" />
      <FilterTabs items={statusTabs} value={statusFilter} onChange={setStatusFilter} />
      <View style={styles.filters}>
        <DropdownFilter title="Employment type" value={typeFilter} options={typeOptions} onChange={setTypeFilter} style={{ flex: 1 }} />
        <Text style={styles.count}>{list.total > 0 ? `${list.total} employee${list.total !== 1 ? 's' : ''}` : ''}</Text>
      </View>

      {list.loading ? <MilikLoader fullscreen /> : (
        <>
          {list.error && list.items.length > 0 ? <ErrorBanner message={list.error} onRetry={list.retry} /> : null}
          <FlatList
            data={list.items}
            keyExtractor={e => e._id}
            renderItem={renderItem}
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.contentNoFab}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={theme.color.primary} />}
            {...longList}
            onEndReached={list.loadMore}
            onEndReachedThreshold={0.3}
            ListEmptyComponent={
              list.error ? <ErrorState message={list.error} onRetry={list.retry} /> : (
                <EmptyState
                  icon="people-outline"
                  title={filtered ? 'No matches' : 'No employees yet'}
                  message={filtered ? 'No employees match your filters.' : 'Employees added on the web appear here.'}
                />
              )
            }
            ListFooterComponent={<LoadingFooter visible={list.loadingMore} />}
          />
        </>
      )}
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  filters: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingBottom: space.md, backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  count:   { flex: 1, textAlign: 'right', fontSize: 12, color: color.textMuted, fontVariant: ['tabular-nums'] },
});

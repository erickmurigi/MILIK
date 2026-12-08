import { useState, useEffect, useCallback } from 'react';
import { FlatList, RefreshControl } from 'react-native';
import landlordPortalApi from '../../services/landlordPortalApi';
import MilikLoader from '../../components/ui/MilikLoader';
import {
  Screen, ListRow, RowSeparator, EmptyState, ErrorState, listStyles, theme, humanizeStatus,
} from '../../components/milik';
import type { Tone } from '../../components/milik';
import { apiError } from '../../utils/pmsFormat';

const fmt = (n: number) => `KES ${Number(n || 0).toLocaleString('en-KE', { minimumFractionDigits: 2 })}`;

const STATUS_TONE: Record<string, Tone> = {
  vacant:         'warning',
  occupied:       'success',
  owner_occupied: 'brand',
  maintenance:    'danger',
  reserved:       'neutral',
  archived:       'neutral',
};

export default function LandlordPortalUnits() {
  const [units, setUnits] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { data } = await landlordPortalApi.get('/landlord-portal/units');
      setUnits(data?.data || []);
      setError(null);
    } catch (err) {
      setError(apiError(err, 'Could not load units.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const onRefresh = () => { setRefreshing(true); load(); };

  if (loading) {
    return <Screen edges={[]}><MilikLoader fullscreen /></Screen>;
  }

  if (error && units.length === 0) {
    return <Screen edges={[]}><ErrorState message={error} onRetry={() => { setLoading(true); load(); }} /></Screen>;
  }

  return (
    <Screen edges={[]}>
      <FlatList
        contentContainerStyle={listStyles.contentNoFab}
        data={units}
        keyExtractor={(item) => item._id}
        ItemSeparatorComponent={RowSeparator}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.color.primary} />}
        ListEmptyComponent={<EmptyState icon="business-outline" title="No units found" />}
        renderItem={({ item }) => (
          <ListRow
            title={`Unit ${item.unitNumber}`}
            subtitle={item.property?.propertyCode ? `${item.property.propertyCode} – ${item.property.propertyName}` : null}
            meta="Rent"
            amount={fmt(item.rent)}
            statusLabel={humanizeStatus(item.status)}
            statusTone={STATUS_TONE[item.status] ?? 'neutral'}
          />
        )}
      />
    </Screen>
  );
}

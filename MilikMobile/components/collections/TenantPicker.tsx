// Full-screen tenant search used by Collections: matching a payment to a tenant, and choosing who gets
// an Equity payment link. Searches on the server, since the tenant list can be far bigger than a page.
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, StyleSheet, FlatList, Pressable, ActivityIndicator} from 'react-native';
import Modal from '../milik/Modal';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import api from '../../services/api';
import MilikLoader from '../ui/MilikLoader';
import { StatusPill, IconButton, Notice, RowSeparator, EmptyState, listStyles, theme } from '../milik';
import { useDebounced } from '../../hooks/usePmsList';
import { apiError } from '../../utils/pmsFormat';
import { useTerms, currentTerms } from '../../utils/terms';

export type TenantOption = {
  _id: string; name: string; tenantCode?: string; phone?: string; status?: string;
  unit?: { unitNumber?: string; property?: { propertyName?: string } } | null;
};

export const INACTIVE_TENANT = ['terminated', 'moved_out', 'inactive', 'evicted'];

export default function TenantPicker({ visible, title, subtitle, notice, initialSearch = '', busy, busyText, onPick, onClose }: {
  visible: boolean;
  title: string;
  subtitle?: string;
  notice?: string;
  initialSearch?: string;
  busy?: boolean;
  busyText?: string;
  onPick: (tenant: TenantOption) => void;
  onClose: () => void;
}) {
  const T = useTerms();
  const [search, setSearch] = useState(initialSearch);
  const [results, setResults] = useState<TenantOption[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const req = useRef(0);

  // each opening starts from what the caller suggests (for a payment, the reference the payer typed)
  useEffect(() => {
    if (!visible) { req.current++; return; }
    setSearch(initialSearch); setResults([]); setError(null);
  }, [visible, initialSearch]);

  const run = useCallback(async (term: string) => {
    const q = term.trim();
    const id = ++req.current;
    if (q.length < 2) { setResults([]); setSearching(false); setError(null); return; }
    setSearching(true);
    try {
      const { data } = await api.get('/tenants', { params: { search: q, limit: 25 } });
      if (id !== req.current) return;
      setResults((data?.data ?? []) as TenantOption[]);
      setError(null);
    } catch (err) {
      if (id !== req.current) return;
      setResults([]);
      setError(apiError(err, `${currentTerms().tenant} search failed.`));
    } finally {
      if (id === req.current) setSearching(false);
    }
  }, []);

  const debounced = useDebounced(search, 350);
  useEffect(() => { if (visible) run(debounced); }, [visible, debounced, run]);

  const close = () => { if (!busy) onClose(); };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
      <SafeAreaView style={s.modal}>
        <View style={s.header}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={s.title}>{title}</Text>
            {subtitle ? <Text style={s.sub}>{subtitle}</Text> : null}
          </View>
          {!busy ? <IconButton icon="close" label="Close" onPress={close} /> : null}
        </View>

        {notice ? <View style={s.notice}><Notice tone="warning" icon="alert-circle-outline" text={notice} /></View> : null}

        <View style={s.searchRow}>
          <View style={s.search}>
            <Ionicons name="search" size={16} color={theme.color.textFaint} />
            <TextInput
              style={s.searchInput}
              placeholder={`${T.tenant} name, code, phone or ID`}
              placeholderTextColor={theme.color.placeholder}
              value={search}
              onChangeText={setSearch}
              autoCorrect={false}
              autoFocus
            />
            {searching ? <ActivityIndicator size="small" color={theme.color.primary} /> : null}
          </View>
        </View>

        {busy ? (
          <View style={s.centered}>
            <MilikLoader size="small" />
            <Text style={s.busyText}>{busyText || 'Working…'}</Text>
          </View>
        ) : (
          <FlatList
            data={results}
            keyExtractor={(item) => item._id}
            keyboardShouldPersistTaps="handled"
            ItemSeparatorComponent={RowSeparator}
            contentContainerStyle={listStyles.contentNoFab}
            renderItem={({ item }) => {
              const inactive = !!item.status && INACTIVE_TENANT.includes(item.status);
              const place = [item.unit?.unitNumber ? `${T.unit} ${item.unit.unitNumber}` : '', item.unit?.property?.propertyName].filter(Boolean).join(' · ');
              const sub = [place, item.phone].filter(Boolean).join(' · ');
              return (
                <Pressable style={({ pressed }) => [s.row, pressed && s.rowPressed]} onPress={() => onPick(item)} accessibilityRole="button">
                  <View style={s.avatar}><Text style={s.avatarText}>{(item.name || '?').charAt(0).toUpperCase()}</Text></View>
                  <View style={s.rowMain}>
                    <Text style={s.rowTitle} numberOfLines={1}>{item.name}{item.tenantCode ? `  ·  ${item.tenantCode}` : ''}</Text>
                    {sub ? <Text style={s.rowSub} numberOfLines={1}>{sub}</Text> : null}
                  </View>
                  {inactive ? (
                    <StatusPill size="sm" label={(item.status ?? '').replace('_', ' ').replace(/^\w/, (ch) => ch.toUpperCase())} tone="danger" />
                  ) : null}
                  <Ionicons name="chevron-forward" size={16} color={theme.color.textFaint} />
                </Pressable>
              );
            }}
            ListEmptyComponent={searching ? null : (
              <EmptyState
                icon="people-outline"
                title={error ? 'Search failed' : search.trim().length < 2 ? `Search ${T.tenants.toLowerCase()}` : `No ${T.tenants.toLowerCase()} found`}
                message={error || (search.trim().length < 2 ? 'Type at least 2 characters.' : 'Try a different name, code or phone.')}
              />
            )}
          />
        )}
      </SafeAreaView>
    </Modal>
  );
}

const { color, space, radius } = theme;
const s = StyleSheet.create({
  modal:       { flex: 1, backgroundColor: color.background },
  header:      { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  title:       { fontSize: 17, fontWeight: '700', color: color.text },
  sub:         { fontSize: 12.5, color: color.textMuted, fontVariant: ['tabular-nums'] },
  notice:      { paddingHorizontal: space.lg, paddingTop: space.md },
  searchRow:   { paddingHorizontal: space.lg, paddingVertical: space.md },
  search:      { height: 40, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, borderRadius: radius.sm, backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: color.border },
  searchInput: { flex: 1, fontSize: 14, color: color.text, paddingVertical: 0 },
  centered:    { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, paddingTop: 60 },
  busyText:    { fontSize: 13, color: color.textMuted },
  row:         { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: 11, minHeight: 56, backgroundColor: color.surface },
  rowPressed:  { backgroundColor: color.pressed },
  rowMain:     { flex: 1, minWidth: 0, gap: 1 },
  rowTitle:    { fontSize: 14.5, fontWeight: '600', color: color.text },
  rowSub:      { fontSize: 12.5, color: color.textMuted },
  avatar:      { width: 34, height: 34, borderRadius: radius.sm, backgroundColor: color.primaryTint, alignItems: 'center', justifyContent: 'center' },
  avatarText:  { fontSize: 14, fontWeight: '800', color: color.primary },
});

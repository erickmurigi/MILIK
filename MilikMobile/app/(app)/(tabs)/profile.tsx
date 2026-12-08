import { ReactNode, useState } from 'react';
import {
  View, Text, StyleSheet, Pressable, Alert, Modal, FlatList, ActivityIndicator, Image, StatusBar, ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useDispatch, useSelector } from 'react-redux';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { clearCredentials, setCredentials } from '../../../redux/slices/authSlice';
import { RootState } from '../../../redux/store';
import { STORAGE_KEYS } from '../../../constants';
import api from '../../../services/api';
import { IconButton, RowSeparator, theme, tones } from '../../../components/milik';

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

export default function ProfileScreen() {
  const router   = useRouter();
  const dispatch = useDispatch();
  const { user, company } = useSelector((s: RootState) => s.auth);

  const [showSwitcher, setShowSwitcher] = useState(false);
  const [companies,    setCompanies]    = useState<any[]>([]);
  const [loadingList,  setLoadingList]  = useState(false);
  const [switching,    setSwitching]    = useState<string | null>(null);

  const displayName =
    [user?.surname, user?.otherNames].filter(Boolean).join(' ') ||
    user?.name || 'User';

  const handleLogout = () => {
    Alert.alert('Sign out', 'Are you sure?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out', style: 'destructive',
        onPress: async () => {
          try {
            await AsyncStorage.removeItem(STORAGE_KEYS.AUTH_TOKEN);
            await AsyncStorage.removeItem(STORAGE_KEYS.USER);
            await AsyncStorage.removeItem(STORAGE_KEYS.COMPANY);
          } catch (_) {}
          dispatch(clearCredentials());
          router.replace('/(auth)/login');
        },
      },
    ]);
  };

  const openSwitcher = async () => {
    setShowSwitcher(true);
    setLoadingList(true);
    try {
      const { data } = await api.get('/auth/accessible-companies');
      setCompanies(data?.companies || []);
    } catch {
      Alert.alert('Not done', 'Could not load companies.');
      setShowSwitcher(false);
    } finally {
      setLoadingList(false);
    }
  };

  const switchTo = async (companyId: string) => {
    setSwitching(companyId);
    try {
      const { data } = await api.post('/auth/switch-company', { companyId });
      const { token, user: newUser, company: newCompany } = data;
      await AsyncStorage.setItem(STORAGE_KEYS.AUTH_TOKEN, token);
      await AsyncStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(newUser));
      await AsyncStorage.setItem(STORAGE_KEYS.COMPANY, JSON.stringify(newCompany));
      await AsyncStorage.setItem(STORAGE_KEYS.LAST_COMPANY, companyId);
      dispatch(setCredentials({ token, user: newUser, company: newCompany }));
      setShowSwitcher(false);
      router.replace('/(app)/(tabs)');
    } catch (err: any) {
      Alert.alert('Not done', err?.response?.data?.message || 'Failed to switch company.');
    } finally {
      setSwitching(null);
    }
  };

  const rows = [
    { icon: 'business-outline',        label: 'Switch company',         onPress: openSwitcher },
    { icon: 'settings-outline',        label: 'Settings',               onPress: undefined },
    { icon: 'help-circle-outline',     label: 'Help & support',         onPress: undefined },
  ];

  return (
    <View style={styles.safe}>
      <TabHeader title="Profile" />

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* Identity */}
        <View style={styles.card}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{displayName.charAt(0).toUpperCase()}</Text>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.name} numberOfLines={1}>{displayName}</Text>
            {user?.email ? <Text style={styles.email} numberOfLines={1}>{user.email}</Text> : null}
            <Text style={styles.company} numberOfLines={1}>{company?.companyName || 'No company selected'}</Text>
          </View>
        </View>

        {/* Menu */}
        <Text style={styles.overline}>Account</Text>
        <View style={styles.menu}>
          {rows.map((row, i) => (
            <View key={row.label}>
              {i > 0 ? <RowSeparator /> : null}
              <Pressable
                style={({ pressed }) => [styles.row, !row.onPress && styles.rowDisabled, pressed && styles.rowPressed]}
                onPress={row.onPress}
                disabled={!row.onPress}
                accessibilityRole="button"
                accessibilityState={{ disabled: !row.onPress }}
              >
                <View style={styles.rowIcon}><Ionicons name={row.icon as any} size={17} color={theme.color.primary} /></View>
                <Text style={styles.rowLabel}>{row.label}</Text>
                {row.onPress ? <Ionicons name="chevron-forward" size={15} color={theme.color.textFaint} /> : null}
              </Pressable>
            </View>
          ))}
        </View>

        <View style={styles.menu}>
          <Pressable
            style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            onPress={handleLogout}
            accessibilityRole="button"
          >
            <View style={[styles.rowIcon, { backgroundColor: tones.danger.bg }]}><Ionicons name="log-out-outline" size={17} color={tones.danger.fg} /></View>
            <Text style={[styles.rowLabel, { color: tones.danger.fg }]}>Sign out</Text>
          </Pressable>
        </View>
      </ScrollView>

      {/* Company switcher sheet */}
      <Modal visible={showSwitcher} animationType="slide" transparent onRequestClose={() => setShowSwitcher(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Switch company</Text>
              <IconButton icon="close" label="Close" onPress={() => setShowSwitcher(false)} />
            </View>

            {loadingList ? (
              <ActivityIndicator style={{ marginVertical: 32 }} color={theme.color.primary} />
            ) : (
              <FlatList
                data={companies}
                keyExtractor={(item) => item._id}
                ItemSeparatorComponent={RowSeparator}
                contentContainerStyle={{ paddingBottom: theme.space.xxl }}
                renderItem={({ item }) => {
                  const isActive  = item._id === company?._id;
                  const isBusy    = switching === item._id;
                  const itemLogoUrl = item.logo
                    ? item.logo.startsWith('http') ? item.logo : `https://milikproperty.com${item.logo}`
                    : null;
                  return (
                    <Pressable
                      style={({ pressed }) => [styles.companyRow, isActive && styles.companyRowActive, pressed && !isActive && styles.rowPressed]}
                      onPress={() => !isActive && switchTo(item._id)}
                      disabled={!!switching}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isActive, busy: isBusy }}
                    >
                      <View style={styles.companyIcon}>
                        {itemLogoUrl
                          ? <Image source={{ uri: itemLogoUrl }} style={styles.companyLogoImg} resizeMode="contain" />
                          : <Ionicons name="business-outline" size={17} color={theme.color.primary} />}
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={[styles.companyRowName, isActive && { color: theme.color.primary }]} numberOfLines={1}>
                          {item.companyName}
                        </Text>
                        {item.town ? <Text style={styles.companyRowSub} numberOfLines={1}>{item.town}</Text> : null}
                      </View>
                      {isBusy
                        ? <ActivityIndicator size="small" color={theme.color.primary} />
                        : isActive
                          ? <Ionicons name="checkmark-circle" size={20} color={theme.color.primary} />
                          : null}
                    </Pressable>
                  );
                }}
              />
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const { color, radius, space } = theme;
const styles = StyleSheet.create({
  safe:      { flex: 1, backgroundColor: color.background },
  band:      { backgroundColor: color.primary },
  bandRow:   { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.lg, minHeight: 56 },
  bandTitle: { flex: 1, fontSize: 20, fontWeight: '800', color: '#fff', letterSpacing: -0.2 },

  scroll:   { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  overline: { ...theme.type.overline, marginTop: space.sm },

  card: {
    flexDirection: 'row', alignItems: 'center', gap: space.lg,
    backgroundColor: color.surface, borderRadius: radius.lg, padding: space.lg,
    borderWidth: StyleSheet.hairlineWidth, borderColor: color.border,
    borderTopWidth: 3, borderTopColor: color.primary,
  },
  avatar:     { width: 52, height: 52, borderRadius: radius.lg, backgroundColor: color.primary, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#fff', fontSize: 22, fontWeight: '800' },
  name:       { fontSize: 17, fontWeight: '800', color: color.text },
  email:      { fontSize: 13, color: color.textMuted },
  company:    { fontSize: 13, color: color.textSecondary, fontWeight: '600' },

  menu: {
    backgroundColor: color.surface, borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, overflow: 'hidden',
  },
  row:         { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, minHeight: 52 },
  rowPressed:  { backgroundColor: color.pressed },
  rowDisabled: { opacity: 0.5 },
  rowIcon:     { width: 32, height: 32, borderRadius: radius.sm, backgroundColor: color.primaryTint, alignItems: 'center', justifyContent: 'center' },
  rowLabel:    { flex: 1, fontSize: 15, fontWeight: '600', color: color.text },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'flex-end' },
  modalSheet: {
    backgroundColor: color.surface,
    borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg,
    maxHeight: '75%',
  },
  modalHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingLeft: space.lg, paddingRight: space.sm, paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border,
  },
  modalTitle: { fontSize: 17, fontWeight: '700', color: color.text },

  companyRow:       { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: 12, minHeight: 56, backgroundColor: color.surface },
  companyRowActive: { backgroundColor: color.primaryTint },
  companyIcon:      { width: 34, height: 34, borderRadius: radius.sm, backgroundColor: color.primaryTint, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  companyLogoImg:   { width: 28, height: 28 },
  companyRowName:   { fontSize: 14.5, fontWeight: '700', color: color.text },
  companyRowSub:    { fontSize: 12, color: color.textMuted, marginTop: 1 },
});

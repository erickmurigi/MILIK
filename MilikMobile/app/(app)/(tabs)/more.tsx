import { View, Text, StyleSheet, Pressable, Alert, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useDispatch, useSelector } from 'react-redux';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { clearCredentials } from '../../../redux/slices/authSlice';
import { RootState } from '../../../redux/store';
import { STORAGE_KEYS } from '../../../constants';
import { unregisterPushNotifications } from '../../../services/pushNotifications';
import { RowSeparator, theme, tones } from '../../../components/milik';

type MenuItem = {
  icon: string;
  label: string;
  onPress: () => void;
  danger?: boolean;
};

export default function MoreScreen() {
  const router   = useRouter();
  const dispatch = useDispatch();
  const { user, company } = useSelector((s: RootState) => s.auth);

  const handleLogout = () => {
    Alert.alert('Sign out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out', style: 'destructive',
        onPress: async () => {
          await unregisterPushNotifications();
          await Promise.all([
            AsyncStorage.removeItem(STORAGE_KEYS.AUTH_TOKEN),
            AsyncStorage.removeItem(STORAGE_KEYS.USER),
            AsyncStorage.removeItem(STORAGE_KEYS.COMPANY),
          ]);
          dispatch(clearCredentials());
          router.replace('/(auth)/login');
        },
      },
    ]);
  };

  const menuItems: MenuItem[] = [
    { icon: 'notifications-outline', label: 'Notifications',    onPress: () => router.push('/notifications' as any) },
    { icon: 'settings-outline',      label: 'Settings',         onPress: () => router.push('/settings' as any) },
    { icon: 'log-out-outline',       label: 'Sign out',         onPress: handleLogout, danger: true },
  ];

  type ShortcutItem = { icon: string; label: string; route: string; moduleKey?: string };

  const mods: string[] = company?.modules
    ? Object.entries(company.modules).filter(([, v]) => v).map(([k]) => k)
    : [];
  const hasModule = (key: string) => mods.length === 0 || mods.includes(key);

  const shortcuts: ShortcutItem[] = [
    { icon: 'document-text-outline',  label: 'Journals',     route: '/accounting/journals',     moduleKey: 'accounts' },
    { icon: 'receipt-outline',        label: 'Vouchers',     route: '/accounting/vouchers',     moduleKey: 'accounts' },
    { icon: 'list-circle-outline',    label: 'Requisitions', route: '/accounting/requisitions', moduleKey: 'accounts' },
    { icon: 'wallet-outline',         label: 'Petty cash',   route: '/accounting/petty-cash',   moduleKey: 'accounts' },
    { icon: 'bar-chart-outline',      label: 'Reports',      route: '/accounting/reports',      moduleKey: 'accounts' },
    { icon: 'phone-portrait-outline', label: 'M-Pesa',       route: '/carwash/mpesa',           moduleKey: 'carwash'  },
  ].filter((s) => !s.moduleKey || hasModule(s.moduleKey));

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scroll}>
        {/* Identity */}
        <View style={styles.profile}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{user?.name?.charAt(0)?.toUpperCase() || 'U'}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.profileName} numberOfLines={1}>{user?.name || 'Field Officer'}</Text>
            <Text style={styles.profileSub} numberOfLines={1}>{company?.companyName || 'Milik'}</Text>
          </View>
        </View>

        {/* Quick shortcuts */}
        {shortcuts.length > 0 ? <Text style={styles.overline}>Quick access</Text> : null}
        <View style={styles.shortcuts}>
          {shortcuts.map((s) => (
            <Pressable
              key={s.label}
              style={({ pressed }) => [styles.shortcutItem, pressed && styles.pressed]}
              onPress={() => router.push(s.route as any)}
              accessibilityRole="button"
              accessibilityLabel={s.label}
            >
              <View style={styles.shortcutIcon}>
                <Ionicons name={s.icon as any} size={18} color={theme.color.primary} />
              </View>
              <Text style={styles.shortcutLabel} numberOfLines={1}>{s.label}</Text>
            </Pressable>
          ))}
        </View>

        {/* Menu */}
        <View style={styles.menu}>
          {menuItems.map((item, i) => (
            <View key={item.label}>
              {i > 0 ? <RowSeparator /> : null}
              <Pressable
                style={({ pressed }) => [styles.menuItem, pressed && styles.pressed]}
                onPress={item.onPress}
                accessibilityRole="button"
              >
                <View style={[styles.menuIcon, item.danger && { backgroundColor: tones.danger.bg }]}>
                  <Ionicons name={item.icon as any} size={17} color={item.danger ? tones.danger.fg : theme.color.primary} />
                </View>
                <Text style={[styles.menuLabel, item.danger && { color: tones.danger.fg }]}>{item.label}</Text>
                {!item.danger ? <Ionicons name="chevron-forward" size={15} color={theme.color.textFaint} /> : null}
              </Pressable>
            </View>
          ))}
        </View>

        <Text style={styles.version}>Milik Mobile · v1.0.0</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const { color, radius, space } = theme;
const styles = StyleSheet.create({
  safe:    { flex: 1, backgroundColor: color.background },
  scroll:  { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  pressed: { backgroundColor: color.pressed },
  profile: {
    flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg,
    backgroundColor: color.surface, borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth, borderColor: color.border,
    borderTopWidth: 3, borderTopColor: color.primary,
  },
  avatar:      { width: 48, height: 48, borderRadius: radius.lg, backgroundColor: color.primary, alignItems: 'center', justifyContent: 'center' },
  avatarText:  { color: '#fff', fontSize: 20, fontWeight: '800' },
  profileName: { fontSize: 17, fontWeight: '700', color: color.text },
  profileSub:  { fontSize: 13, color: color.textMuted, marginTop: 2 },
  overline:    { ...theme.type.overline, marginTop: space.sm },
  shortcuts:   { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  shortcutItem: {
    width: '31%', flexGrow: 1, alignItems: 'center', gap: 6, paddingVertical: space.md, minHeight: 72,
    backgroundColor: color.surface, borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth, borderColor: color.border,
  },
  shortcutIcon:  { width: 36, height: 36, borderRadius: radius.md, backgroundColor: color.primaryTint, alignItems: 'center', justifyContent: 'center' },
  shortcutLabel: { fontSize: 11.5, fontWeight: '700', color: color.text, textAlign: 'center' },
  menu: {
    backgroundColor: color.surface, borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, overflow: 'hidden',
  },
  menuItem:  { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, minHeight: 52 },
  menuIcon:  { width: 32, height: 32, borderRadius: radius.sm, backgroundColor: color.primaryTint, alignItems: 'center', justifyContent: 'center' },
  menuLabel: { flex: 1, fontSize: 15, fontWeight: '600', color: color.text },
  version:   { textAlign: 'center', marginTop: space.md, fontSize: 11, color: color.textFaint },
});

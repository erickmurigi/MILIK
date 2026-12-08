import { ReactNode, useEffect, useState } from 'react';
import { View, Text, StyleSheet, Switch, Alert, ActivityIndicator, StatusBar } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '../../../components/milik';
import {
  isBiometricHardwareReady,
  isBiometricLockEnabled,
  setBiometricLockEnabled,
  authenticateWithBiometrics,
} from '../../../utils/biometricLock';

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

export default function SettingsScreen() {
  const [checking,         setChecking]         = useState(true);
  const [hardwareReady,    setHardwareReady]    = useState(false);
  const [lockEnabled,      setLockEnabled]       = useState(false);
  const [toggling,         setToggling]          = useState(false);

  useEffect(() => {
    (async () => {
      const [ready, enabled] = await Promise.all([
        isBiometricHardwareReady(),
        isBiometricLockEnabled(),
      ]);
      setHardwareReady(ready);
      setLockEnabled(ready && enabled);
      setChecking(false);
    })();
  }, []);

  const handleToggle = async (next: boolean) => {
    if (toggling) return;
    setToggling(true);
    try {
      if (next) {
        const confirmed = await authenticateWithBiometrics();
        if (!confirmed) {
          Alert.alert('Not enabled', 'Biometric check failed, so the lock was not turned on.');
          return;
        }
      }
      await setBiometricLockEnabled(next);
      setLockEnabled(next);
    } finally {
      setToggling(false);
    }
  };

  return (
    <View style={styles.safe}>
      <TabHeader title="Settings" />

      <View style={styles.body}>
        <Text style={styles.overline}>Security</Text>
        <View style={styles.card}>
          <View style={styles.row}>
            <View style={styles.rowIcon}>
              <Ionicons name="finger-print-outline" size={17} color={theme.color.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowLabel}>Unlock with Face ID / fingerprint</Text>
              <Text style={styles.rowSub}>
                {checking
                  ? 'Checking device support…'
                  : hardwareReady
                  ? 'Require biometric verification when opening the app'
                  : 'No biometrics set up on this device'}
              </Text>
            </View>
            {checking || toggling ? (
              <ActivityIndicator color={theme.color.primary} />
            ) : (
              <Switch
                value={lockEnabled}
                onValueChange={handleToggle}
                disabled={!hardwareReady}
                trackColor={{ false: theme.color.border, true: theme.color.primary }}
                thumbColor="#fff"
                accessibilityLabel="Unlock with Face ID or fingerprint"
              />
            )}
          </View>
        </View>
      </View>
    </View>
  );
}

const { color, radius, space } = theme;
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.background },
  band:      { backgroundColor: color.primary },
  bandRow:   { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.lg, minHeight: 56 },
  bandTitle: { flex: 1, fontSize: 20, fontWeight: '800', color: '#fff', letterSpacing: -0.2 },
  body:     { padding: space.lg, gap: space.sm },
  overline: { ...theme.type.overline },
  card: {
    backgroundColor: color.surface, borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, overflow: 'hidden',
  },
  row:      { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, minHeight: 56 },
  rowIcon:  { width: 32, height: 32, borderRadius: radius.sm, backgroundColor: color.primaryTint, alignItems: 'center', justifyContent: 'center' },
  rowLabel: { fontSize: 15, fontWeight: '600', color: color.text },
  rowSub:   { fontSize: 12, color: color.textMuted, marginTop: 2 },
});

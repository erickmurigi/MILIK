import { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Switch, Alert, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../../../constants/colors';
import {
  isBiometricHardwareReady,
  isBiometricLockEnabled,
  setBiometricLockEnabled,
  authenticateWithBiometrics,
} from '../../../utils/biometricLock';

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
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <Text style={styles.title}>Settings</Text>
      </View>

      <Text style={styles.sectionLabel}>SECURITY</Text>
      <View style={styles.card}>
        <View style={styles.row}>
          <View style={styles.rowIcon}>
            <Ionicons name="finger-print-outline" size={20} color={Colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.rowLabel}>Unlock with Face ID / Fingerprint</Text>
            <Text style={styles.rowSub}>
              {checking
                ? 'Checking device support…'
                : hardwareReady
                ? 'Require biometric verification when opening the app'
                : 'No biometrics set up on this device'}
            </Text>
          </View>
          {checking || toggling ? (
            <ActivityIndicator color={Colors.primary} />
          ) : (
            <Switch
              value={lockEnabled}
              onValueChange={handleToggle}
              disabled={!hardwareReady}
              trackColor={{ false: Colors.border, true: Colors.primary }}
              thumbColor={Colors.white}
            />
          )}
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.background },
  header: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8 },
  title: { fontSize: 22, fontWeight: '800', color: Colors.text },
  sectionLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1.2, color: '#94A3B8', marginHorizontal: 20, marginBottom: 10, marginTop: 12 },
  card: {
    marginHorizontal: 20,
    backgroundColor: Colors.white,
    borderRadius: 18, borderWidth: 1, borderColor: Colors.border,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 14,
    paddingHorizontal: 18, paddingVertical: 16,
  },
  rowIcon: {
    width: 36, height: 36, borderRadius: 10,
    backgroundColor: Colors.primaryFaded,
    alignItems: 'center', justifyContent: 'center',
  },
  rowLabel: { fontSize: 15, fontWeight: '600', color: Colors.text },
  rowSub:   { fontSize: 12, color: Colors.textMuted, marginTop: 2 },
});

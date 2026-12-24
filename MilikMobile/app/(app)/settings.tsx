import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Linking, Text } from 'react-native';
import { useRouter } from 'expo-router';
import { useSelector } from 'react-redux';
import api from '../../services/api';
import { RootState } from '../../redux/store';
import { registerForPushNotificationsAsync, notificationsAllowed } from '../../services/pushNotifications';
import { apiError } from '../../utils/pmsFormat';
import { SITE_URL, appVersionLabel } from '../../utils/appInfo';
import { MenuGroup, MenuRow, theme } from '../../components/milik';
import { canUnlockWithPhone, hasBiometrics } from '../../utils/biometricLock';
import { milikAlert } from '../../components/milik/dialog';

export default function SettingsScreen() {
  const router  = useRouter();
  const company = useSelector((s: RootState) => s.auth.company);

  const [lockSub, setLockSub] = useState('Checking this phone…');
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all([canUnlockWithPhone(), hasBiometrics()]).then(([phone, bio]) => {
      if (!alive) return;
      setLockSub(!phone
        ? 'No screen lock on this phone: Milik asks for your password'
        : `Unlock with ${bio ? 'fingerprint, face or' : "the phone's"} PIN`);
    });
    return () => { alive = false; };
  }, []);

  // Registers this phone again (asking for permission if needed), then asks the server to send a
  // test and report what Expo/Google said, so a broken setup can be pinned down in seconds.
  const sendTest = async () => {
    if (testing) return;
    setTesting(true);
    try {
      const token = await registerForPushNotificationsAsync();
      if (!token) {
        if (!(await notificationsAllowed())) {
          milikAlert(
            'Notifications are off',
            'Milik is not allowed to show notifications on this phone. Turn them on in the phone settings, then try again.',
            [{ text: 'Cancel', style: 'cancel' }, { text: 'Open settings', onPress: () => Linking.openSettings() }],
          );
        } else {
          milikAlert('Could not set up notifications', 'This phone could not get a notification address. Check the internet connection and try again.');
        }
        return;
      }
      // Only this phone is tested, so the answer is about this phone, not another one on the account.
      const { data } = await api.post('/push/test', { token });
      const errors = (data?.errors || []).filter(Boolean);
      if (data?.delivered > 0) {
        milikAlert('Test sent', 'A test notification was delivered to this phone. If you did not see it, check that Milik notifications are allowed and the phone is not on Do Not Disturb.');
      } else if (data?.sent > 0 && !errors.length) {
        milikAlert('Test sent', 'The test is on its way and should arrive in a few seconds. If it does not, check that Milik notifications are allowed and the phone is not on Do Not Disturb.');
      } else {
        milikAlert('Not delivered', `${errors.join(', ') || 'The notification service did not accept the test.'}\n\nPlease send this message to Milik support.`);
      }
    } catch (err) {
      milikAlert('Could not send test', apiError(err, 'The server could not send a test notification.'));
    } finally {
      setTesting(false);
    }
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
      <MenuGroup title="Security" footer="Milik locks when you open it, after a minute away, or after five minutes untouched.">
        <MenuRow
          icon="finger-print-outline"
          label="App lock · always on"
          sub={lockSub}
        />
      </MenuGroup>

      <MenuGroup title="Notifications" footer="Payment alerts, approvals and reminders arrive as notifications on this phone.">
        <MenuRow
          icon="notifications-outline"
          label="Send test notification"
          sub="Check that alerts reach this phone"
          onPress={sendTest}
          busy={testing}
        />
        <MenuRow
          icon="options-outline"
          label="Phone notification settings"
          sub="Sound, banners and Do Not Disturb for Milik"
          onPress={() => Linking.openSettings().catch(() => {})}
          external
        />
      </MenuGroup>

      <MenuGroup title="Company">
        <MenuRow
          icon="business-outline"
          label={company?.companyName || 'No company selected'}
          sub={[company?.companyCode, company?.town].filter(Boolean).join(' · ') || undefined}
        />
      </MenuGroup>

      <MenuGroup title="About">
        <MenuRow icon="help-circle-outline" label="Help & support" onPress={() => router.push('/help' as any)} />
        <MenuRow icon="globe-outline" label="Milik website" sub="milikproperty.com" onPress={() => Linking.openURL(SITE_URL).catch(() => {})} external />
        <MenuRow icon="shield-checkmark-outline" label="Privacy policy" onPress={() => Linking.openURL(`${SITE_URL}/privacy-policy.html`).catch(() => {})} external />
        <MenuRow icon="information-circle-outline" label="App version" right={<Text style={styles.value}>{appVersionLabel()}</Text>} />
      </MenuGroup>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.color.background },
  body:   { padding: theme.space.lg, gap: theme.space.sm, paddingBottom: theme.space.xxl },
  value:  { fontSize: 13, fontWeight: '600', color: theme.color.textMuted },
});

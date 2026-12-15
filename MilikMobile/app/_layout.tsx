import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Keyboard, Modal, View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Provider, useDispatch } from 'react-redux';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { store } from '../redux/store';
import { setCredentials, clearCredentials } from '../redux/slices/authSlice';
import { setLandlordPortalCredentials, clearLandlordPortalCredentials } from '../redux/slices/landlordPortalAuthSlice';
import { STORAGE_KEYS } from '../constants';
import { Colors } from '../constants/colors';
import { refreshAuthToken } from '../services/api';
import { registerForPushNotificationsAsync } from '../services/pushNotifications';
import MilikLoader from '../components/ui/MilikLoader';
import UpdateBanner from '../components/ui/UpdateBanner';
import { isBiometricLockEnabled, isBiometricHardwareReady, authenticateWithBiometrics } from '../utils/biometricLock';
import { isPlayStoreUpdateAvailable } from '../utils/appUpdates';

// A short trip to the system camera/photo picker also fires a background->active
// transition — only treat time away past this threshold as "left the app" worth
// re-locking for; anything shorter is just a native picker sheet.
const RELOCK_AFTER_BACKGROUND_MS = 60_000;

// The lock covers the app instead of replacing it: removing the navigator while locked lost the
// user's place and broke anything navigating at that moment, such as a tapped notification.
function BiometricGate({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<'checking' | 'locked' | 'unlocked'>('checking');
  const backgroundedAt = useRef<number | null>(null);
  const authInFlight   = useRef(false);

  const evaluate = useCallback(async () => {
    const enabled = await isBiometricLockEnabled();
    if (!enabled) { setState('unlocked'); return; }
    // Fingerprint/face removed from the phone since the lock was turned on: the prompt could never
    // succeed and the user would be stuck on the lock screen, so let them in (Settings shows it off).
    if (!(await isBiometricHardwareReady())) { setState('unlocked'); return; }
    const [token, lpToken] = await Promise.all([
      AsyncStorage.getItem(STORAGE_KEYS.AUTH_TOKEN),
      AsyncStorage.getItem(STORAGE_KEYS.LANDLORD_PORTAL_TOKEN),
    ]);
    setState(token || lpToken ? 'locked' : 'unlocked');
  }, []);

  const tryUnlock = useCallback(async () => {
    if (authInFlight.current) return;
    authInFlight.current = true;
    try {
      const ok = await authenticateWithBiometrics();
      if (ok) setState('unlocked');
    } finally {
      authInFlight.current = false;
    }
  }, []);

  useEffect(() => {
    evaluate();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'background') {
        backgroundedAt.current = Date.now();
      } else if (next === 'active') {
        const awayMs = backgroundedAt.current ? Date.now() - backgroundedAt.current : 0;
        if (awayMs > RELOCK_AFTER_BACKGROUND_MS) evaluate();
      }
    });
    return () => sub.remove();
  }, [evaluate]);

  useEffect(() => {
    if (state !== 'locked') return;
    Keyboard.dismiss();
    tryUnlock();
  }, [state, tryUnlock]);

  const lockScreen = (
      <View style={lockStyles.wrap}>
        <View style={lockStyles.iconCircle}>
          <Ionicons name="lock-closed" size={28} color={Colors.primary} />
        </View>
        <Text style={lockStyles.title}>Milik is locked</Text>
        <Text style={lockStyles.sub}>Verify to continue</Text>
        <TouchableOpacity style={lockStyles.btn} onPress={tryUnlock} activeOpacity={0.85}>
          <Ionicons name="finger-print-outline" size={18} color={Colors.white} />
          <Text style={lockStyles.btnText}>Unlock</Text>
        </TouchableOpacity>
      </View>
  );

  return (
    <View style={{ flex: 1 }}>
      {children}
      {state !== 'unlocked' ? (
        <View style={lockStyles.cover}>
          {state === 'checking' ? <MilikLoader fullscreen /> : lockScreen}
        </View>
      ) : null}
      {/* Also as a modal: covers any sheet that was open, and stops Back reaching the screens behind. */}
      <Modal visible={state === 'locked'} animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={() => {}}>
        {lockScreen}
      </Modal>
    </View>
  );
}

const lockStyles = StyleSheet.create({
  cover: { ...StyleSheet.absoluteFill, zIndex: 100, elevation: 100, backgroundColor: Colors.background },
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.background, gap: 6 },
  iconCircle: {
    width: 64, height: 64, borderRadius: 8, backgroundColor: Colors.primaryFaded,
    alignItems: 'center', justifyContent: 'center', marginBottom: 8,
  },
  title: { fontSize: 18, fontWeight: '800', color: Colors.text },
  sub:   { fontSize: 13, color: Colors.textMuted, marginBottom: 20 },
  btn: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: Colors.primary, paddingHorizontal: 24, height: 46,
    borderRadius: 4,
  },
  btnText: { color: Colors.white, fontSize: 15, fontWeight: '700' },
});

function AuthRestorer() {
  const dispatch = useDispatch();

  useEffect(() => {
    (async () => {
      try {
        const [token, userRaw, companyRaw] = await Promise.all([
          AsyncStorage.getItem(STORAGE_KEYS.AUTH_TOKEN),
          AsyncStorage.getItem(STORAGE_KEYS.USER),
          AsyncStorage.getItem(STORAGE_KEYS.COMPANY),
        ]);

        if (token && userRaw && companyRaw) {
          dispatch(setCredentials({
            token,
            user:    JSON.parse(userRaw),
            company: JSON.parse(companyRaw),
          }));
          refreshAuthToken();
          registerForPushNotificationsAsync();
        } else {
          dispatch(clearCredentials());
        }
      } catch {
        dispatch(clearCredentials());
      }
    })();

    // Hydrated in parallel, independently of the staff session above — a device can have
    // either, both, or neither logged in at once.
    (async () => {
      try {
        const [lpToken, lpLandlordRaw, lpCompanyRaw] = await Promise.all([
          AsyncStorage.getItem(STORAGE_KEYS.LANDLORD_PORTAL_TOKEN),
          AsyncStorage.getItem(STORAGE_KEYS.LANDLORD_PORTAL_LANDLORD),
          AsyncStorage.getItem(STORAGE_KEYS.LANDLORD_PORTAL_COMPANY),
        ]);

        if (lpToken && lpLandlordRaw) {
          dispatch(setLandlordPortalCredentials({
            token:    lpToken,
            landlord: JSON.parse(lpLandlordRaw),
            company:  lpCompanyRaw ? JSON.parse(lpCompanyRaw) : null,
          }));
        } else {
          dispatch(clearLandlordPortalCredentials());
        }
      } catch {
        dispatch(clearLandlordPortalCredentials());
      }
    })();

    // Keeps an active user's session alive indefinitely — re-check whenever they bring
    // the app back to the foreground, not just on a fresh launch (the common case for a
    // mobile app is resuming from background, not relaunching from a killed state).
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') refreshAuthToken();
    });
    return () => sub.remove();
  }, []);

  return null;
}

export default function RootLayout() {
  const [updateAvailable, setUpdateAvailable] = useState(false);

  useEffect(() => {
    isPlayStoreUpdateAvailable().then(setUpdateAvailable);
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <Provider store={store}>
        <AuthRestorer />
        <StatusBar style="light" />
        <BiometricGate>
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen name="(auth)" />
            <Stack.Screen name="(app)" />
            <Stack.Screen name="(landlord-portal)" />
          </Stack>
          <UpdateBanner visible={updateAvailable} onDismiss={() => setUpdateAvailable(false)} />
        </BiometricGate>
      </Provider>
    </GestureHandlerRootView>
  );
}

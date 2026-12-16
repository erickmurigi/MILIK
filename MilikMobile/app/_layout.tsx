import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Image, Keyboard, Modal, View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Provider, useSelector } from 'react-redux';
import { store, RootState } from '../redux/store';
import { Colors } from '../constants/colors';
import { refreshAuthToken } from '../services/api';
import { openSession, shouldLock, Launch } from '../services/launch';
import { registerForPushNotificationsAsync } from '../services/pushNotifications';
import { stopPushNotifications } from '../services/pushSignOut';
import UpdateBanner from '../components/ui/UpdateBanner';
import { authenticateWithBiometrics } from '../utils/biometricLock';
import { isPlayStoreUpdateAvailable } from '../utils/appUpdates';

// The opening screen stays up while the saved session is read, so the first thing anyone sees is the
// screen they need. Reading starts here, before React draws anything.
SplashScreen.preventAutoHideAsync().catch(() => {});
SplashScreen.setOptions({ duration: 250, fade: true });
const opening = openSession();

// A short trip to the system camera/photo picker also fires a background->active
// transition — only treat time away past this threshold as "left the app" worth
// re-locking for; anything shorter is just a native picker sheet.
const RELOCK_AFTER_BACKGROUND_MS = 60_000;

// The lock covers the app instead of replacing it: removing the navigator while locked lost the
// user's place and broke anything navigating at that moment, such as a tapped notification.
function BiometricGate({ startLocked, children }: { startLocked: boolean; children: React.ReactNode }) {
  const [locked, setLocked] = useState(startLocked);
  const backgroundedAt = useRef<number | null>(null);
  const authInFlight   = useRef(false);

  const tryUnlock = useCallback(async () => {
    if (authInFlight.current) return;
    authInFlight.current = true;
    try {
      const ok = await authenticateWithBiometrics();
      if (ok) setLocked(false);
    } finally {
      authInFlight.current = false;
    }
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'background') {
        backgroundedAt.current = Date.now();
      } else if (next === 'active') {
        const awayMs = backgroundedAt.current ? Date.now() - backgroundedAt.current : 0;
        if (awayMs > RELOCK_AFTER_BACKGROUND_MS) {
          const { auth, landlordPortalAuth } = store.getState();
          shouldLock(!!auth.token || !!landlordPortalAuth.token).then(setLocked);
        }
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!locked) return;
    Keyboard.dismiss();
    tryUnlock();
  }, [locked, tryUnlock]);

  const lockScreen = (
      <View style={lockStyles.wrap}>
        <Image source={require('../assets/splash-mark.png')} style={lockStyles.mark} fadeDuration={0} />
        <View style={lockStyles.foot}>
          <Text style={lockStyles.title}>Milik is locked</Text>
          <TouchableOpacity style={lockStyles.btn} onPress={tryUnlock} activeOpacity={0.85} accessibilityRole="button">
            <Ionicons name="finger-print-outline" size={18} color={Colors.white} />
            <Text style={lockStyles.btnText}>Unlock</Text>
          </TouchableOpacity>
        </View>
      </View>
  );

  return (
    <View style={{ flex: 1 }}>
      {children}
      {locked ? <View style={lockStyles.cover}>{lockScreen}</View> : null}
      {/* Also as a modal: covers any sheet that was open, and stops Back reaching the screens behind. */}
      <Modal visible={locked} animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={() => {}}>
        {lockScreen}
      </Modal>
    </View>
  );
}

const lockStyles = StyleSheet.create({
  cover: { ...StyleSheet.absoluteFill, zIndex: 100, elevation: 100, backgroundColor: Colors.primary },
  // Same logo, size and place as the opening screen (app.json), so a locked launch doesn't jump.
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.primary },
  mark: { width: 120, height: 120 },
  foot: { position: 'absolute', left: 24, right: 24, bottom: 72, alignItems: 'center', gap: 16 },
  title: { fontSize: 15, fontWeight: '700', color: Colors.white },
  btn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, alignSelf: 'stretch',
    backgroundColor: Colors.accent, height: 46, borderRadius: 4,
  },
  btnText: { color: Colors.white, fontSize: 15, fontWeight: '700' },
});

/** Takes the opening screen down once the right first screen is there: Home, sign-in, the portal or the lock. */
function OpeningScreen({ locked }: { locked: boolean }) {
  const signedIn = useSelector((s: RootState) => !!s.auth.token);
  const segments = useSegments() as string[];
  const ready    = locked || signedIn || (segments.length > 0 && segments[0] !== '(app)');

  useEffect(() => {
    if (!ready) return;
    const frame = requestAnimationFrame(() => SplashScreen.hide());
    return () => cancelAnimationFrame(frame);
  }, [ready]);

  // Never leave anyone looking at the logo if something above goes wrong.
  useEffect(() => {
    const t = setTimeout(() => SplashScreen.hide(), 5000);
    return () => clearTimeout(t);
  }, []);

  return null;
}

/** Work that nobody is waiting to see, kept out of the way of the first screen. */
function useAfterOpening(opened: boolean, onUpdateAvailable: (available: boolean) => void) {
  useEffect(() => {
    if (!opened) return;
    const t = setTimeout(() => {
      if (store.getState().auth.token) registerForPushNotificationsAsync();
      else stopPushNotifications(); // finishes a sign-out whose request to the server didn't get through
      isPlayStoreUpdateAvailable().then(onUpdateAvailable);
    }, 2000);

    // Keeps an active user's session alive indefinitely — re-check whenever they bring
    // the app back to the foreground, not just on a fresh launch (the common case for a
    // mobile app is resuming from background, not relaunching from a killed state).
    refreshAuthToken();
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') refreshAuthToken();
    });
    return () => { clearTimeout(t); sub.remove(); };
  }, [opened, onUpdateAvailable]);
}

export default function RootLayout() {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [launch, setLaunch] = useState<Launch | null>(null);

  useEffect(() => { opening.then(setLaunch); }, []);
  useAfterOpening(!!launch, setUpdateAvailable);

  if (!launch) return null; // the opening screen is still up

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <Provider store={store}>
        <OpeningScreen locked={launch.locked} />
        <StatusBar style="light" />
        <BiometricGate startLocked={launch.locked}>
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

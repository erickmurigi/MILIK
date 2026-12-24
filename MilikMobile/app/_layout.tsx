import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Image, Keyboard, Modal, View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack, useRouter, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Provider, useSelector } from 'react-redux';
import { store, RootState } from '../redux/store';
import { Colors } from '../constants/colors';
import { refreshSession } from '../services/api';
import { openSession, Launch } from '../services/launch';
import { registerForPushNotificationsAsync } from '../services/pushNotifications';
import { stopPushNotifications } from '../services/pushSignOut';
import { setAppLocked, noteActivity, getLastActivityAt } from '../utils/appLock';
import { DialogHost } from '../components/milik/dialog';
import { authenticateWithBiometrics, canUnlockWithPhone } from '../utils/biometricLock';
import { endSession } from '../hooks/useSignOut';

// The opening screen stays up while the saved session is read, so the first thing anyone sees is the
// screen they need. Reading starts here, before React draws anything.
SplashScreen.preventAutoHideAsync().catch(() => {});
SplashScreen.setOptions({ duration: 250, fade: true });
const opening = openSession();

// A short trip to the system camera/photo picker (or the unlock prompt itself) also fires a
// background->active transition — only time away past this counts as "left the app".
const RELOCK_AFTER_BACKGROUND_MS = 60_000;
// Open on the screen but untouched this long: locks, like a banking app. Checked every 15 s.
const RELOCK_AFTER_IDLE_MS = 5 * 60_000;
const IDLE_CHECK_EVERY_MS = 15_000;

// Every touch start passes here first (capture phase), even ones a child then handles; it never takes
// the touch. Modals draw in their own window, so components/milik/Modal does the same inside them.
const countTouch = () => { noteActivity(); return false; };

const isSignedIn = () => {
  const { auth, landlordPortalAuth } = store.getState();
  return !!auth.token || !!landlordPortalAuth.token;
};

// Always on while signed in: opening the app, a minute away, or five minutes untouched locks it.
// Unlocking uses the phone's own fingerprint, face or PIN; a phone with none of those (or anyone
// who can't pass it) signs in again with the Milik password. The login is only renewed after an
// unlock, so a phone nobody unlocks lets its login run out (7 days) instead of living for ever.
// The lock covers the app instead of replacing it: removing the navigator while locked lost the
// user's place and broke anything navigating at that moment, such as a tapped notification.
function BiometricGate({ startLocked, children }: { startLocked: boolean; children: React.ReactNode }) {
  const router = useRouter();
  const [locked, setLocked] = useState(startLocked);
  const [phoneUnlock, setPhoneUnlock] = useState(true); // false: this phone has no screen lock at all
  const lockedRef      = useRef(startLocked);
  const backgroundedAt = useRef<number | null>(null);
  const authInFlight   = useRef(false);

  const lock = useCallback(() => {
    if (lockedRef.current || !isSignedIn()) return;
    lockedRef.current = true;
    setLocked(true);
  }, []);

  const unlocked = useCallback(() => {
    lockedRef.current = false;
    noteActivity();
    setLocked(false);
    refreshSession();
  }, []);

  const tryUnlock = useCallback(async () => {
    if (authInFlight.current) return;
    authInFlight.current = true;
    try {
      const usable = await canUnlockWithPhone();
      setPhoneUnlock(usable);
      if (usable && (await authenticateWithBiometrics())) unlocked();
    } finally {
      authInFlight.current = false;
    }
  }, [unlocked]);

  const signInWithPassword = useCallback(async () => {
    await endSession({ portal: true });
    lockedRef.current = false;
    setLocked(false);
    router.replace('/(auth)/login');
  }, [router]);

  // Not signed in at start (nothing to lock) — the first renewal happens here instead.
  useEffect(() => { if (!startLocked && isSignedIn()) refreshSession(); }, [startLocked]);

  useEffect(() => {
    let idleTimer: ReturnType<typeof setInterval> | null = null;
    const watchIdle = () => {
      if (idleTimer) clearInterval(idleTimer);
      idleTimer = setInterval(() => {
        if (Date.now() - getLastActivityAt() >= RELOCK_AFTER_IDLE_MS) lock();
      }, IDLE_CHECK_EVERY_MS);
    };
    watchIdle();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'background') {
        backgroundedAt.current = Date.now();
        if (idleTimer) { clearInterval(idleTimer); idleTimer = null; }
      } else if (next === 'active') {
        const now = Date.now();
        const awayMs = backgroundedAt.current ? now - backgroundedAt.current : 0;
        backgroundedAt.current = null;
        if (awayMs > RELOCK_AFTER_BACKGROUND_MS || now - getLastActivityAt() >= RELOCK_AFTER_IDLE_MS) lock();
        else if (!lockedRef.current && isSignedIn()) refreshSession();
        watchIdle();
      }
    });
    return () => { sub.remove(); if (idleTimer) clearInterval(idleTimer); };
  }, [lock]);

  useEffect(() => { setAppLocked(locked); }, [locked]);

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
          {phoneUnlock ? (
            <TouchableOpacity style={lockStyles.btn} onPress={tryUnlock} activeOpacity={0.85} accessibilityRole="button">
              <Ionicons name="finger-print-outline" size={18} color={Colors.white} />
              <Text style={lockStyles.btnText}>Unlock</Text>
            </TouchableOpacity>
          ) : (
            <Text style={lockStyles.note}>This phone has no screen lock, so Milik asks for your password.</Text>
          )}
          <TouchableOpacity
            style={phoneUnlock ? undefined : lockStyles.btn}
            onPress={signInWithPassword}
            activeOpacity={0.7}
            accessibilityRole="button"
            hitSlop={8}
          >
            <Text style={phoneUnlock ? lockStyles.link : lockStyles.btnText}>
              {phoneUnlock ? 'Use password instead' : 'Sign in with password'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
  );

  return (
    <View style={{ flex: 1 }} onStartShouldSetResponderCapture={countTouch}>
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
  link: { color: Colors.white, fontSize: 13, fontWeight: '600', opacity: 0.85 },
  note: { color: Colors.white, fontSize: 13, textAlign: 'center', opacity: 0.85 },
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
function useAfterOpening(opened: boolean) {
  useEffect(() => {
    if (!opened) return;
    const t = setTimeout(() => {
      if (store.getState().auth.token) registerForPushNotificationsAsync();
      else stopPushNotifications(); // finishes a sign-out whose request to the server didn't get through
    }, 2000);

    // Renewing the login lives in BiometricGate: only after an unlock, or on coming back unlocked.
    return () => clearTimeout(t);
  }, [opened]);
}

export default function RootLayout() {
  const [launch, setLaunch] = useState<Launch | null>(null);

  useEffect(() => { opening.then(setLaunch); }, []);
  useAfterOpening(!!launch);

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
        </BiometricGate>
        <DialogHost />
      </Provider>
    </GestureHandlerRootView>
  );
}

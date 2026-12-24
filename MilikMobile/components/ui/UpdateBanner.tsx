import { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import Modal from '../milik/Modal';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused } from 'expo-router';
import { theme } from '../../constants/theme';
import { useAppLocked } from '../../utils/appLock';
import { isPlayStoreUpdateAvailable, openPlayStoreListing } from '../../utils/appUpdates';

// Many people never close the app fully, so it also asks when they come back to it, not only at launch.
const ASK_AGAIN_MS    = 5 * 60 * 1000;
const REMIND_AGAIN_MS = 4 * 60 * 60 * 1000;

let available = false;
let askedAt   = 0;
let laterAt   = 0;

/**
 * Google Play has a newer version: a popup over the whole screen, then a bar at the top of Home that
 * stays until the update is installed. "Later" closes the popup; it returns the next time the app is
 * started, or on coming back to it a few hours later.
 */
export default function UpdateBanner() {
  const [show, setShow]   = useState(available);
  const [popup, setPopup] = useState(false);
  const focused = useIsFocused();
  const locked  = useAppLocked();

  useEffect(() => {
    const ask = async () => {
      if (Date.now() - askedAt > ASK_AGAIN_MS) {
        askedAt   = Date.now();
        available = await isPlayStoreUpdateAvailable();
      }
      setShow(available);
      setPopup(available && Date.now() - laterAt > REMIND_AGAIN_MS);
    };
    const t   = setTimeout(ask, 2000); // a moment after Home is up
    const sub = AppState.addEventListener('change', (next) => { if (next === 'active') ask(); });
    return () => { clearTimeout(t); sub.remove(); };
  }, []);

  const close  = () => { laterAt = Date.now(); setPopup(false); };
  const update = () => { close(); openPlayStoreListing(); };

  if (!show) return null;
  return (
    <>
      <Pressable onPress={update} style={styles.bar} accessibilityRole="button" accessibilityLabel="Update Milik">
        <Ionicons name="arrow-up-circle" size={22} color="#fff" />
        <Text style={styles.barText} numberOfLines={1}>Milik has a new update</Text>
        <View style={styles.barBtn}><Text style={styles.barBtnText}>Update</Text></View>
      </Pressable>

      {/* Only on Home, so it never interrupts a payment being typed, and never over the fingerprint lock. */}
      <Modal visible={popup && focused && !locked} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={close}>
        <View style={styles.backdrop}>
          <View style={styles.card} accessibilityViewIsModal>
            <View style={styles.head}>
              <Ionicons name="arrow-up-circle" size={56} color="#fff" />
            </View>
            <View style={styles.body}>
              <Text style={styles.title}>Milik has a new update</Text>
              <Text style={styles.msg}>Update now to get the latest fixes and improvements. Your records stay as they are.</Text>
              <Pressable onPress={update} style={styles.primary} accessibilityRole="button">
                <Text style={styles.primaryText}>Update now</Text>
              </Pressable>
              <Pressable onPress={close} style={styles.later} accessibilityRole="button">
                <Text style={styles.laterText}>Later</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const { color, radius, space } = theme;

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, paddingHorizontal: space.md,
    backgroundColor: color.accent, borderRadius: radius.md,
  },
  barText:    { flex: 1, fontSize: 14.5, fontWeight: '700', color: '#fff' },
  barBtn:     { paddingHorizontal: space.md, height: 34, justifyContent: 'center', borderRadius: radius.sm, backgroundColor: '#fff' },
  barBtnText: { color: color.accent, fontSize: 13, fontWeight: '800' },

  backdrop: { flex: 1, justifyContent: 'center', padding: space.xxl, backgroundColor: 'rgba(15,23,42,0.7)' },
  card:     { width: '100%', maxWidth: 420, alignSelf: 'center', backgroundColor: color.surface, borderRadius: radius.lg, overflow: 'hidden' },
  head:     { alignItems: 'center', paddingVertical: space.xxl, backgroundColor: color.accent },
  body:     { padding: space.xl, gap: space.md },
  title:    { fontSize: 20, fontWeight: '800', textAlign: 'center', color: color.text },
  msg:      { fontSize: 14, lineHeight: 21, textAlign: 'center', color: color.textSecondary },
  primary:  { height: 50, alignItems: 'center', justifyContent: 'center', marginTop: space.xs, borderRadius: radius.sm, backgroundColor: color.accent },
  primaryText: { fontSize: 16, fontWeight: '800', color: '#fff' },
  later:       { height: 44, alignItems: 'center', justifyContent: 'center' },
  laterText:   { fontSize: 14, fontWeight: '600', color: color.textMuted },
});

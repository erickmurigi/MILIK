import { useEffect, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { theme } from '../../constants/theme';
import { isPlayStoreUpdateAvailable, openPlayStoreListing } from '../../utils/appUpdates';

// Asked once each time the app is opened, a moment after Home is up.
let available = false;
let asked = false;

/** One line at the top of Home when Google Play has a newer version. Not floating: it used to sit on
 *  top of the Home / Alerts / Profile tabs. */
export default function UpdateBanner() {
  const [visible, setVisible] = useState(available);

  useEffect(() => {
    if (asked) return;
    const t = setTimeout(() => {
      asked = true;
      isPlayStoreUpdateAvailable().then((yes) => { available = yes; setVisible(yes); });
    }, 2000);
    return () => clearTimeout(t);
  }, []);

  if (!visible) return null;
  return (
    <View style={styles.card}>
      <Ionicons name="arrow-up-circle" size={18} color={theme.color.accent} />
      <Text style={styles.text} numberOfLines={1}>New version available</Text>
      <Pressable onPress={openPlayStoreListing} style={styles.update} accessibilityRole="button">
        <Text style={styles.updateText}>Update</Text>
      </Pressable>
      <Pressable onPress={() => { available = false; setVisible(false); }} hitSlop={10} accessibilityRole="button" accessibilityLabel="Not now">
        <Ionicons name="close" size={18} color={theme.color.textMuted} />
      </Pressable>
    </View>
  );
}

const { color, radius, space } = theme;

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 46, paddingHorizontal: space.md,
    backgroundColor: color.accentTint, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, borderColor: color.accent,
  },
  text: { flex: 1, fontSize: 13.5, fontWeight: '600', color: color.text },
  update: { paddingHorizontal: space.md, height: 32, justifyContent: 'center', borderRadius: radius.sm, backgroundColor: color.accent },
  updateText: { color: '#fff', fontSize: 13, fontWeight: '700' },
});

import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Colors } from '../../constants/colors';
import { openPlayStoreListing } from '../../utils/appUpdates';

export default function UpdateBanner({ visible, onDismiss }: { visible: boolean; onDismiss: () => void }) {
  if (!visible) return null;

  return (
    <View style={styles.wrap} pointerEvents="box-none">
      <View style={styles.card}>
        <Ionicons name="arrow-up-circle" size={20} color={Colors.white} />
        <Text style={styles.text}>A new version of Milik is available</Text>
        <TouchableOpacity onPress={openPlayStoreListing} activeOpacity={0.85} style={styles.updateBtn}>
          <Text style={styles.updateBtnText}>Update</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={onDismiss} activeOpacity={0.7} style={styles.dismissBtn}>
          <Ionicons name="close" size={16} color={Colors.white} />
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    paddingHorizontal: 12, paddingBottom: 16,
  },
  card: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: Colors.primary, borderRadius: 6,
    paddingVertical: 10, paddingHorizontal: 12,
    shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  text: { flex: 1, color: Colors.white, fontSize: 13, fontWeight: '600' },
  updateBtn: { backgroundColor: Colors.accent, borderRadius: 4, paddingVertical: 6, paddingHorizontal: 12 },
  updateBtnText: { color: Colors.white, fontSize: 13, fontWeight: '800' },
  dismissBtn: { padding: 4 },
});

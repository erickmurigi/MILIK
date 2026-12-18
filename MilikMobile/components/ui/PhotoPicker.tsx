import { useState } from 'react';
import { View, Text, Image, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as ImagePicker from 'expo-image-picker';
import { Colors } from '../../constants/colors';
import { milikAlert } from '../milik/dialog';

type Props = {
  images:    string[];    // local file uris (staged) or remote https urls (already uploaded) — both just render as thumbnails
  onAdd:     (uris: string[]) => void | Promise<void>;
  onRemove?: (index: number) => void | Promise<void>;
  max?:      number;
  label?:    string;
  busy?:     boolean;     // disables add/remove while a save/upload is in flight elsewhere
};

export default function PhotoPicker({ images, onAdd, onRemove, max = 10, label = 'PHOTOS', busy }: Props) {
  const [picking, setPicking] = useState(false);
  const remaining = Math.max(0, max - images.length);

  const pickFrom = async (source: 'camera' | 'library') => {
    if (remaining <= 0) {
      milikAlert('Limit reached', `You can attach up to ${max} photos.`);
      return;
    }
    const perm = source === 'camera'
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      milikAlert('Permission needed', `Allow access to your ${source === 'camera' ? 'camera' : 'photos'} to attach pictures.`);
      return;
    }
    setPicking(true);
    try {
      const result = source === 'camera'
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.6 })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ['images'], quality: 0.6, allowsMultipleSelection: true, selectionLimit: remaining,
          });
      if (!result.canceled && result.assets?.length) {
        await onAdd(result.assets.slice(0, remaining).map(a => a.uri));
      }
    } catch (_) {
      milikAlert('Error', 'Could not open the picker.');
    } finally {
      setPicking(false);
    }
  };

  const choose = () => {
    milikAlert('Add Photo', undefined, [
      { text: 'Take Photo', onPress: () => pickFrom('camera') },
      { text: 'Choose from Library', onPress: () => pickFrom('library') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  return (
    <View style={styles.wrap}>
      {label ? <Text style={styles.label}>{label}{images.length ? ` (${images.length}/${max})` : ''}</Text> : null}
      <View style={styles.grid}>
        {images.map((uri, i) => (
          <View key={`${uri}-${i}`} style={styles.thumbWrap}>
            <View style={styles.thumbInner}>
              <Image source={{ uri }} style={styles.thumb} />
            </View>
            {onRemove && !busy ? (
              <TouchableOpacity
                style={styles.removeBtn}
                onPress={() => onRemove(i)}
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
              >
                <Ionicons name="close-circle" size={20} color={Colors.danger} />
              </TouchableOpacity>
            ) : null}
          </View>
        ))}
        {remaining > 0 ? (
          <TouchableOpacity style={styles.addTile} onPress={choose} disabled={picking || busy}>
            {picking || busy ? (
              <ActivityIndicator size="small" color={Colors.primary} />
            ) : (
              <>
                <Ionicons name="camera-outline" size={22} color={Colors.primary} />
                <Text style={styles.addTileText}>Add</Text>
              </>
            )}
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap:  { gap: 8 },
  label: { fontSize: 12.5, fontWeight: '700', color: Colors.text },
  grid:  { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },

  thumbWrap:  { width: 76, height: 76 },
  thumbInner: { flex: 1, borderRadius: 4, overflow: 'hidden' },
  thumb:      { width: '100%', height: '100%', backgroundColor: Colors.borderLight },
  removeBtn:  { position: 'absolute', top: -6, right: -6, backgroundColor: Colors.white, borderRadius: 10 },

  addTile: {
    width: 76, height: 76, borderRadius: 4,
    borderWidth: 1, borderColor: '#CBD5E1', borderStyle: 'dashed',
    alignItems: 'center', justifyContent: 'center', gap: 4,
    backgroundColor: Colors.white,
  },
  addTileText: { fontSize: 10, fontWeight: '700', color: Colors.primary },
});

// Barcode scanning with the phone's camera (expo-camera CameraView). Each code is handed to onCode once;
// the same code is ignored for a moment so one item isn't added three times. Typing the code is the fallback.
// Mounted only while open (the parent renders it conditionally), so each opening starts clean.
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import Modal from '../milik/Modal';
import { Button, TextField, theme } from '../milik';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const { color, radius, space } = theme;
const TYPES = ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'code93', 'itf14', 'codabar', 'qr'] as const;

export default function ScannerSheet({ visible, onClose, onCode, last, placeholder = 'Or type the barcode / SKU', idle = 'Point the camera at the barcode', what = 'barcodes' }: {
  visible: boolean; onClose: () => void; onCode: (code: string) => void; last?: string;
  /** wording for other codes (serial numbers / IMEIs) */
  placeholder?: string; idle?: string; what?: string;
}) {
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [typed, setTyped] = useState('');
  const seen = useRef<{ code: string; at: number }>({ code: '', at: 0 });

  // first time: ask straight away instead of showing a button
  const undetermined = permission?.status === 'undetermined';
  useEffect(() => { if (visible && undetermined) requestPermission(); }, [visible, undetermined, requestPermission]);

  const onScanned = useCallback(({ data }: BarcodeScanningResult) => {
    const code = String(data || '').trim();
    if (!code) return;
    const now = Date.now();
    if (seen.current.code === code && now - seen.current.at < 1500) return;
    seen.current = { code, at: now };
    onCode(code);
  }, [onCode]);

  const submitTyped = () => { const q = typed.trim(); if (q) { onCode(q); setTyped(''); } };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={[s.fill, { paddingTop: insets.top, paddingBottom: insets.bottom + space.md }]}>
        <View style={s.cam}>
          {/* only one camera preview at a time: the view is mounted only while the sheet shows */}
          {visible && permission?.granted ? (
            <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: [...TYPES] }} onBarcodeScanned={onScanned} />
          ) : (
            <View style={s.noCam}>
              <Text style={s.noCamTxt}>
                {permission && !permission.granted && !permission.canAskAgain
                  ? 'Camera access is off for Milik. Turn it on in the phone settings, or type the code below.'
                  : `Milik needs the camera to scan ${what}.`}
              </Text>
              {permission && !permission.granted && permission.canAskAgain ? (
                <Button title="Allow camera" icon="camera-outline" variant="accent" onPress={requestPermission} />
              ) : null}
            </View>
          )}
          <View pointerEvents="none" style={s.frame} />
        </View>
        <View style={s.panel}>
          <Text style={s.hint} numberOfLines={1}>{last ? `Added: ${last}` : idle}</Text>
          <View style={s.row}>
            <TextField value={typed} onChangeText={setTyped} placeholder={placeholder} autoCapitalize="characters"
              returnKeyType="search" onSubmitEditing={submitTyped} containerStyle={{ flex: 1 }} />
            <Button title="Add" onPress={submitTyped} disabled={!typed.trim()} />
          </View>
          <Button title="Done" variant="outline" onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  fill:     { flex: 1, backgroundColor: color.primaryDark },
  cam:      { flex: 1, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  frame:    { position: 'absolute', width: '72%', height: 150, borderWidth: 2, borderColor: color.accent, borderRadius: radius.lg },
  noCam:    { padding: space.xl, gap: space.md, alignItems: 'center' },
  noCamTxt: { color: color.textInverse, fontSize: 14, textAlign: 'center', lineHeight: 20 },
  panel:    { backgroundColor: color.surface, padding: space.lg, gap: space.sm, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  hint:     { fontSize: 13, fontWeight: '700', color: color.textSecondary },
  row:      { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
});

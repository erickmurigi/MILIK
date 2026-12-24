import { Modal as NativeModal, StyleSheet, View, type ModalProps } from 'react-native';
import { noteActivity } from '../../utils/appLock';

/** React Native's Modal, with touches inside it counted as use for the app lock: a modal draws in its
 *  own window, so the five-minute idle lock (app/_layout.tsx) would not see someone working in a sheet. */
// Notes the touch and never takes it, so everything inside behaves exactly as before.
const countTouch = () => { noteActivity(); return false; };

export default function Modal({ children, ...props }: ModalProps) {
  return (
    <NativeModal {...props}>
      <View style={styles.fill} onStartShouldSetResponderCapture={countTouch}>{children}</View>
    </NativeModal>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });

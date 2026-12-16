import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * Last thing inside every bottom sheet. Sheets reach the very bottom of the screen, so on phones with
 * Back / Home / Recents buttons this lifts the sheet's own buttons clear of them. It takes no room on
 * phones that use swipe gestures, where the sheet's normal padding is enough.
 */
export default function SheetFoot() {
  const height = Math.max(0, useSafeAreaInsets().bottom - 16);
  return height ? <View style={{ height }} /> : null;
}

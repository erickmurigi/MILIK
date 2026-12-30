import { Stack } from 'expo-router';
import { stackScreenOptions } from '../../../constants/theme';

// The till draws its own green bar (branch · till · shift · cashier), so its header is off.
export default function PosLayout() {
  return (
    <Stack screenOptions={stackScreenOptions}>
      <Stack.Screen name="index" options={{ title: 'Till', headerShown: false }} />
    </Stack>
  );
}

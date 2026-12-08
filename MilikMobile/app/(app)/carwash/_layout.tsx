import { Stack } from 'expo-router';
import { stackScreenOptions } from '../../../constants/theme';


export default function CarWashLayout() {
  return (
    <Stack
      screenOptions={stackScreenOptions}
    >
      <Stack.Screen name="index"        options={{ title: 'Car Wash' }} />
      <Stack.Screen name="jobs/index"   options={{ title: 'Jobs Queue' }} />
      <Stack.Screen name="jobs/new"     options={{ title: 'New Job' }} />
      <Stack.Screen name="jobs/[id]"    options={{ title: 'Job Detail' }} />
      <Stack.Screen name="mpesa/index"  options={{ title: 'M-Pesa Notifications' }} />
    </Stack>
  );
}

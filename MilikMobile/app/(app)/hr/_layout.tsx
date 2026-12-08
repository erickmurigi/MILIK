import { Stack } from 'expo-router';
import { stackScreenOptions } from '../../../constants/theme';


export default function HRLayout() {
  return (
    <Stack
      screenOptions={stackScreenOptions}
    >
      <Stack.Screen name="index"              options={{ title: 'Human Resources'   }} />
      <Stack.Screen name="employees/index"    options={{ title: 'Employees'         }} />
      <Stack.Screen name="employees/[id]"     options={{ title: 'Employee Profile'  }} />
      <Stack.Screen name="leave/index"        options={{ title: 'Leave Applications'}} />
      <Stack.Screen name="leave/new"          options={{ title: 'New Leave Application'}} />
      <Stack.Screen name="attendance/index"   options={{ title: 'Attendance'        }} />
    </Stack>
  );
}

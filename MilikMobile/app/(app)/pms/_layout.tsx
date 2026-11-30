import { Stack } from 'expo-router';
import { Colors } from '../../../constants/colors';

export default function PMSLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown:      true,
        headerStyle:      { backgroundColor: Colors.primary },
        headerTintColor:  Colors.white,
        headerTitleStyle: { fontWeight: '700', fontSize: 17 },
        headerBackTitle:  'Back',
      }}
    >
      <Stack.Screen name="index"                  options={{ title: 'Property Management' }} />
      <Stack.Screen name="landlords/index"        options={{ title: 'Landlords' }} />
      <Stack.Screen name="landlords/new"          options={{ title: 'New Landlord' }} />
      <Stack.Screen name="landlords/[id]"         options={{ title: 'Landlord' }} />
      <Stack.Screen name="landlords/receipts/index" options={{ title: 'Landlord Receipts' }} />
      <Stack.Screen name="landlords/receipts/new"   options={{ title: 'New Landlord Receipt' }} />
      <Stack.Screen name="landlords/receipts/[id]"  options={{ title: 'Landlord Receipt' }} />
      <Stack.Screen name="landlords/statements/index" options={{ title: 'Landlord Statements' }} />
      <Stack.Screen name="landlords/statements/[id]"  options={{ title: 'Statement' }} />
      <Stack.Screen name="landlords/advancements/index" options={{ title: 'Advancements' }} />
      <Stack.Screen name="landlords/advancements/[id]"  options={{ title: 'Advancement' }} />
      <Stack.Screen name="landlords/standing-orders/index" options={{ title: 'Standing Orders' }} />
      <Stack.Screen name="tenants/index"          options={{ title: 'Tenants' }} />
      <Stack.Screen name="tenants/[id]"           options={{ title: 'Tenant Profile' }} />
      <Stack.Screen name="tenants/[id]/statement" options={{ title: 'Statement' }} />
      <Stack.Screen name="invoices/index"         options={{ title: 'Invoices' }} />
      <Stack.Screen name="invoices/new"           options={{ title: 'Book Invoice' }} />
      <Stack.Screen name="invoices/[id]"          options={{ title: 'Invoice' }} />
      <Stack.Screen name="receipts/index"         options={{ title: 'Receipts' }} />
      <Stack.Screen name="receipts/new"           options={{ title: 'Record Payment' }} />
      <Stack.Screen name="receipts/[id]"          options={{ title: 'Receipt' }} />
      <Stack.Screen name="penalties/index"        options={{ title: 'Late Penalties' }} />
      <Stack.Screen name="maintenance/index"      options={{ title: 'Maintenance' }} />
      <Stack.Screen name="maintenance/new"        options={{ title: 'New Request' }} />
      <Stack.Screen name="maintenance/[id]"       options={{ title: 'Maintenance Request' }} />
      <Stack.Screen name="inspections/index"      options={{ title: 'Inspections' }} />
      <Stack.Screen name="inspections/new"        options={{ title: 'New Inspection' }} />
      <Stack.Screen name="inspections/[id]"       options={{ title: 'Inspection' }} />
      <Stack.Screen name="meters/index"           options={{ title: 'Meter Readings' }} />
      <Stack.Screen name="meters/new"             options={{ title: 'New Reading' }} />
      <Stack.Screen name="mpesa/index"            options={{ title: 'M-Pesa Notifications' }} />
      <Stack.Screen name="delinquency/index"      options={{ title: 'Delinquency Report' }} />
      <Stack.Screen name="properties/index"      options={{ title: 'Properties' }} />
      <Stack.Screen name="properties/[id]"       options={{ title: 'Property' }} />
      <Stack.Screen name="zones/index"           options={{ title: 'Zones' }} />
    </Stack>
  );
}

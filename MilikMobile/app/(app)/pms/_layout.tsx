import { Stack } from 'expo-router';
import { stackScreenOptions } from '../../../constants/theme';
import { useTerms } from '../../../utils/terms';

export default function PMSLayout() {
  const T = useTerms();
  return (
    <Stack
      screenOptions={stackScreenOptions}
    >
      <Stack.Screen name="index"                  options={{ title: 'Property Management' }} />
      <Stack.Screen name="landlords/index"        options={{ title: T.landlords }} />
      <Stack.Screen name="landlords/new"          options={{ title: `New ${T.landlord}` }} />
      <Stack.Screen name="landlords/[id]"         options={{ title: T.landlord }} />
      <Stack.Screen name="landlords/receipts/index" options={{ title: `${T.landlord} ${T.receipts}` }} />
      <Stack.Screen name="landlords/receipts/new"   options={{ title: `New ${T.landlord} ${T.receipt}` }} />
      <Stack.Screen name="landlords/receipts/[id]"  options={{ title: `${T.landlord} ${T.receipt}` }} />
      <Stack.Screen name="landlords/statements/index" options={{ title: `${T.landlord} Statements` }} />
      <Stack.Screen name="landlords/statements/[id]"  options={{ title: 'Statement' }} />
      <Stack.Screen name="landlords/advancements/index" options={{ title: 'Advancements' }} />
      <Stack.Screen name="landlords/advancements/[id]"  options={{ title: 'Advancement' }} />
      <Stack.Screen name="landlords/standing-orders/index" options={{ title: 'Standing Orders' }} />
      <Stack.Screen name="tenants/index"          options={{ title: T.tenants }} />
      <Stack.Screen name="tenants/[id]"           options={{ title: `${T.tenant} Profile` }} />
      <Stack.Screen name="tenants/new"            options={{ title: `New ${T.tenant}` }} />
      <Stack.Screen name="tenants/[id]/statement" options={{ title: 'Statement' }} />
      <Stack.Screen name="tenants/[id]/opening"   options={{ title: 'Opening Invoices' }} />
      <Stack.Screen name="tenants/[id]/move-out"  options={{ title: 'Move Out' }} />
      <Stack.Screen name="tenants/[id]/deposit"   options={{ title: 'Settle Deposit' }} />
      <Stack.Screen name="units/index"            options={{ title: 'Units' }} />
      <Stack.Screen name="units/[id]"             options={{ title: 'Unit' }} />
      <Stack.Screen name="invoices/index"         options={{ title: T.invoices }} />
      <Stack.Screen name="invoices/new"           options={{ title: `Book ${T.invoice}` }} />
      <Stack.Screen name="invoices/[id]"          options={{ title: T.invoice }} />
      <Stack.Screen name="receipts/index"         options={{ title: T.receipts }} />
      <Stack.Screen name="receipts/new"           options={{ title: 'Record Payment' }} />
      <Stack.Screen name="receipts/[id]"          options={{ title: T.receipt }} />
      <Stack.Screen name="penalties/index"        options={{ title: 'Late Penalties' }} />
      <Stack.Screen name="maintenance/index"      options={{ title: 'Maintenance' }} />
      <Stack.Screen name="maintenance/new"        options={{ title: 'New Request' }} />
      <Stack.Screen name="maintenance/[id]"       options={{ title: 'Maintenance Request' }} />
      <Stack.Screen name="inspections/index"      options={{ title: 'Inspections' }} />
      <Stack.Screen name="inspections/new"        options={{ title: 'New Inspection' }} />
      <Stack.Screen name="inspections/[id]"       options={{ title: 'Inspection' }} />
      <Stack.Screen name="meters/index"           options={{ title: `${T.meter} Readings` }} />
      <Stack.Screen name="meters/new"             options={{ title: 'New Reading' }} />
      <Stack.Screen name="collections/index"      options={{ title: 'Collections' }} />
      <Stack.Screen name="mpesa/index"            options={{ title: 'Collections' }} />
      <Stack.Screen name="delinquency/index"      options={{ title: 'Delinquency Report' }} />
      <Stack.Screen name="reports/index"             options={{ title: 'Reports' }} />
      <Stack.Screen name="reports/rental-collection" options={{ title: 'Rent Collection' }} />
      <Stack.Screen name="reports/paid-balance"      options={{ title: 'Paid & Balance' }} />
      <Stack.Screen name="reports/property-income"   options={{ title: `${T.property} Income` }} />
      <Stack.Screen name="reports/vacancy"           options={{ title: 'Vacancy' }} />
      <Stack.Screen name="properties/index"      options={{ title: T.properties }} />
      <Stack.Screen name="properties/[id]"       options={{ title: T.property }} />
      <Stack.Screen name="zones/index"           options={{ title: 'Zones' }} />
    </Stack>
  );
}

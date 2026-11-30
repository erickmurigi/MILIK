import { Stack } from 'expo-router';
import { useSaleSettings } from '../../../hooks/useSaleSettings';
import { SC } from '../../../utils/sales';

export default function SalesLayout() {
  // Screen titles use the company's own words (Deal / Buyer / Listing can be renamed on the web)
  const { terms: T } = useSaleSettings();
  return (
    <Stack
      screenOptions={{
        headerStyle:      { backgroundColor: SC },
        headerTintColor:  '#fff',
        headerTitleStyle: { fontWeight: '800', fontSize: 16 },
        headerBackTitle:  '',
      }}
    >
      <Stack.Screen name="index"          options={{ title: T.saleModule }} />
      <Stack.Screen name="leads/index"    options={{ title: T.saleLeads }} />
      <Stack.Screen name="leads/new"      options={{ title: `New ${T.saleLead}` }} />
      <Stack.Screen name="leads/[id]"     options={{ title: T.saleLead }} />
      <Stack.Screen name="deals/index"    options={{ title: T.saleDeals }} />
      <Stack.Screen name="deals/new"      options={{ title: `New ${T.saleDeal}` }} />
      <Stack.Screen name="deals/[id]"     options={{ title: T.saleDeal }} />
      <Stack.Screen name="listings/index" options={{ title: T.saleListings }} />
      <Stack.Screen name="listings/new"   options={{ title: `New ${T.saleListing}` }} />
      <Stack.Screen name="listings/[id]"  options={{ title: T.saleListing }} />
      <Stack.Screen name="offers/index"   options={{ title: T.saleOffers }} />
      <Stack.Screen name="offers/new"     options={{ title: `New ${T.saleOffer}` }} />
      <Stack.Screen name="offers/[id]"    options={{ title: T.saleOffer }} />
      <Stack.Screen name="buyers/index"   options={{ title: T.saleBuyers }} />
      <Stack.Screen name="buyers/[id]"    options={{ title: T.saleBuyer }} />
      <Stack.Screen name="agents"               options={{ title: T.saleAgents }} />
      <Stack.Screen name="commissions"         options={{ title: 'Commissions Due' }} />
      <Stack.Screen name="overdue-instalments" options={{ title: 'Overdue Instalments' }} />
      <Stack.Screen name="reports/index"       options={{ title: 'Reports' }} />
      <Stack.Screen name="reports/sales"       options={{ title: 'Sales Register' }} />
      <Stack.Screen name="reports/monthly/[year]/[month]" options={{ title: 'Month Detail' }} />
      <Stack.Screen name="reports/cash-flow"   options={{ title: 'Cash Flow Forecast' }} />
      <Stack.Screen name="reports/funnel"      options={{ title: 'Conversion Funnel' }} />
      <Stack.Screen name="reports/deposits-pending" options={{ title: 'Deposits Pending' }} />
      <Stack.Screen name="reports/commission-receivable" options={{ title: 'Commission Receivable' }} />
      <Stack.Screen name="reports/commission-earned-vs-received" options={{ title: 'Earned vs Received' }} />
    </Stack>
  );
}

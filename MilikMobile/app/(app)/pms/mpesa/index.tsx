// The old M-Pesa screen is now one channel of Collections; kept so existing links still open it.
import { Redirect } from 'expo-router';

export default function MpesaRedirect() {
  return <Redirect href={'/pms/collections?channel=mpesa' as any} />;
}

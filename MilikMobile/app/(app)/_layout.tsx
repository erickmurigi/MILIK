import { useEffect, useRef } from 'react';
import { Stack, useRouter, Href } from 'expo-router';
import { useSelector } from 'react-redux';
import { RootState } from '../../redux/store';
import { stackScreenOptions } from '../../constants/theme';
import { useNotificationTap } from '../../hooks/useNotificationTap';
import { startSettingsSync } from '../../utils/settingsSync';

export default function AppLayout() {
  const router  = useRouter();
  const token   = useSelector((s: RootState) => s.auth.token);
  const loading = useSelector((s: RootState) => s.auth.loading);
  const landlordPortalToken   = useSelector((s: RootState) => s.landlordPortalAuth.token);
  const landlordPortalLoading = useSelector((s: RootState) => s.landlordPortalAuth.loading);

  useNotificationTap(!loading && !!token);
  // Settings are changed on the web: coming back to the app reads them again (utils/settingsSync.ts)
  useEffect(() => (token ? startSettingsSync() : undefined), [token]);

  useEffect(() => {
    if (loading || landlordPortalLoading || token) return;
    // No staff session — a landlord who only ever logged into the portal must land back
    // in the landlord-portal tree on a cold launch, not get bounced to the staff login.
    router.replace((landlordPortalToken ? '/(landlord-portal)' : '/(auth)/login') as Href);
  }, [loading, token, landlordPortalLoading, landlordPortalToken]);

  // Opened signed out: go straight to sign-in without drawing Home first. After a sign-out the screens
  // stay until the sign-in page replaces them.
  const wasSignedIn = useRef(false);
  if (token) wasSignedIn.current = true;
  if (!wasSignedIn.current) return null;

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="(tabs)"   options={{ headerShown: false }} />
      <Stack.Screen name="pms"      options={{ headerShown: false }} />
      <Stack.Screen name="carwash"    options={{ headerShown: false }} />
      <Stack.Screen name="accounting" options={{ headerShown: false }} />
      <Stack.Screen name="hr"          options={{ headerShown: false }} />
      <Stack.Screen name="inventory"   options={{ headerShown: false }} />
      <Stack.Screen name="pos"         options={{ headerShown: false }} />
      <Stack.Screen name="sales"       options={{ headerShown: false }} />
      <Stack.Screen name="settings"    options={{ ...stackScreenOptions, headerShown: true, title: 'Settings' }} />
      <Stack.Screen name="help"        options={{ ...stackScreenOptions, headerShown: true, title: 'Help & support' }} />
    </Stack>
  );
}

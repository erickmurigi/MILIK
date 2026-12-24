import { useCallback } from 'react';

import { useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { STORAGE_KEYS } from '../constants';
import { clearCredentials } from '../redux/slices/authSlice';
import { clearLandlordPortalCredentials } from '../redux/slices/landlordPortalAuthSlice';
import { store } from '../redux/store';
import { forgetEverything } from '../services/memory';
import { stopPushNotifications } from '../services/pushSignOut';
import { milikAlert } from '../components/milik/dialog';

/** Ends the staff session on this phone (and the landlord portal one too when asked), no questions asked. */
export const endSession = async ({ portal = false } = {}) => {
  stopPushNotifications();
  const keys = [STORAGE_KEYS.AUTH_TOKEN, STORAGE_KEYS.USER, STORAGE_KEYS.COMPANY, STORAGE_KEYS.HOME_FIGURES];
  if (portal) keys.push(STORAGE_KEYS.LANDLORD_PORTAL_TOKEN, STORAGE_KEYS.LANDLORD_PORTAL_LANDLORD, STORAGE_KEYS.LANDLORD_PORTAL_COMPANY);
  await Promise.all(keys.map((key) => AsyncStorage.removeItem(key))).catch(() => {});
  forgetEverything();
  store.dispatch(clearCredentials());
  if (portal) store.dispatch(clearLandlordPortalCredentials());
};

/** The one Sign out action (More and Profile): asks, stops this phone's notifications, ends the session. */
export function useSignOut() {
  const router = useRouter();
  return useCallback(() => {
    milikAlert('Sign out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out', style: 'destructive',
        onPress: async () => {
          await endSession();
          router.replace('/(auth)/login');
        },
      },
    ]);
  }, [router]);
}

import { useCallback } from 'react';

import { useRouter } from 'expo-router';
import { useDispatch } from 'react-redux';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { STORAGE_KEYS } from '../constants';
import { clearCredentials } from '../redux/slices/authSlice';
import { forgetEverything } from '../services/memory';
import { stopPushNotifications } from '../services/pushSignOut';
import { milikAlert } from '../components/milik/dialog';

/** The one Sign out action (More and Profile): asks, stops this phone's notifications, ends the session. */
export function useSignOut() {
  const router = useRouter();
  const dispatch = useDispatch();
  return useCallback(() => {
    milikAlert('Sign out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out', style: 'destructive',
        onPress: async () => {
          stopPushNotifications();
          await Promise.all(
            [STORAGE_KEYS.AUTH_TOKEN, STORAGE_KEYS.USER, STORAGE_KEYS.COMPANY, STORAGE_KEYS.HOME_FIGURES].map((key) => AsyncStorage.removeItem(key)),
          ).catch(() => {});
          forgetEverything();
          dispatch(clearCredentials());
          router.replace('/(auth)/login');
        },
      },
    ]);
  }, [dispatch, router]);
}

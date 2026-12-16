import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';
import { API_BASE_URL, STORAGE_KEYS } from '../constants';

// Kept apart from pushNotifications.ts because services/api.ts uses it too, and that file imports api.

const stop = async (): Promise<void> => {
  try {
    const token = await AsyncStorage.getItem(STORAGE_KEYS.PUSH_TOKEN);
    if (!token) return;
    // Plain axios: this has to work when the session is already gone.
    await axios.post(`${API_BASE_URL}/push/unregister`, { token }, { timeout: 15000 });
    await AsyncStorage.removeItem(STORAGE_KEYS.PUSH_TOKEN);
  } catch (_) {
    // No network. The saved token stays, so the next signed-out launch tries again.
  }
};

let current: Promise<void> = Promise.resolve();

// Every way out of a session calls this: the Sign out button, an expired or revoked session, and a
// signed-out launch. Don't await it before leaving the screen; it may be waiting on a bad connection.
export const stopPushNotifications = (): Promise<void> => {
  // The phone itself stops showing them straight away, even if our server can't be reached.
  Notifications.unregisterForNotificationsAsync().catch(() => {});
  Notifications.dismissAllNotificationsAsync().catch(() => {});
  current = current.then(stop);
  return current;
};

// Signing in again waits for an unfinished sign-out, which would otherwise remove the new registration.
export const pushSignOutDone = (): Promise<void> => current;

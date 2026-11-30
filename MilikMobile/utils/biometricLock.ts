import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuthentication from 'expo-local-authentication';
import { STORAGE_KEYS } from '../constants';

export const isBiometricHardwareReady = async (): Promise<boolean> => {
  try {
    const [hasHardware, isEnrolled] = await Promise.all([
      LocalAuthentication.hasHardwareAsync(),
      LocalAuthentication.isEnrolledAsync(),
    ]);
    return hasHardware && isEnrolled;
  } catch {
    return false;
  }
};

export const isBiometricLockEnabled = async (): Promise<boolean> => {
  try {
    return (await AsyncStorage.getItem(STORAGE_KEYS.BIOMETRIC_LOCK_ENABLED)) === 'true';
  } catch {
    return false;
  }
};

export const setBiometricLockEnabled = async (enabled: boolean): Promise<void> => {
  try {
    await AsyncStorage.setItem(STORAGE_KEYS.BIOMETRIC_LOCK_ENABLED, enabled ? 'true' : 'false');
  } catch {
    // Best-effort — worst case the toggle doesn't persist and the user retries.
  }
};

export const authenticateWithBiometrics = async (): Promise<boolean> => {
  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: 'Unlock Milik',
      disableDeviceFallback: false,
      cancelLabel: 'Cancel',
    });
    return result.success;
  } catch {
    return false;
  }
};

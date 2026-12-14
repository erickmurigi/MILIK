import Constants from 'expo-constants';
import { Platform } from 'react-native';

export const SITE_URL       = 'https://milikproperty.com';
export const SUPPORT_PHONE  = '+254141455841';
export const SUPPORT_PHONE_DISPLAY = '0141 455 841';
export const SUPPORT_EMAIL  = 'miliksystem@gmail.com';
export const SUPPORT_WHATSAPP = '254141455841';

/** "1.0.3 (16)": the version people see plus the store build number, for support conversations. */
export function appVersionLabel() {
  const cfg = Constants.expoConfig;
  const build = Platform.OS === 'ios' ? cfg?.ios?.buildNumber : cfg?.android?.versionCode;
  return `${cfg?.version || '—'}${build ? ` (${build})` : ''}`;
}

/** One line describing this phone, attached to problem reports. */
export function deviceLabel() {
  return `${Platform.OS} ${String(Platform.Version)}`;
}

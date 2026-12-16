// What the app has to know before it can show its first screen, read in one go from the phone.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { store } from '../redux/store';
import { setCredentials, clearCredentials } from '../redux/slices/authSlice';
import { setLandlordPortalCredentials, clearLandlordPortalCredentials } from '../redux/slices/landlordPortalAuthSlice';
import { STORAGE_KEYS as K } from '../constants';
import { isBiometricHardwareReady, isBiometricLockEnabled } from '../utils/biometricLock';
import { recallHomeFigures } from './homeFigures';

export type Launch = { locked: boolean };

/** Fingerprint/face removed from the phone since the lock was turned on: the prompt could never succeed
 *  and the user would be stuck on the lock screen, so they are let in (Settings shows it off). */
export const shouldLock = async (signedIn: boolean): Promise<boolean> =>
  signedIn && (await isBiometricLockEnabled()) && (await isBiometricHardwareReady());

const parse = (raw?: string | null) => {
  try { return raw ? JSON.parse(raw) : null; } catch { return null; }
};

/** Restores the saved session into the store. Never throws: anything unreadable counts as signed out. */
export const openSession = async (): Promise<Launch> => {
  let saved: Record<string, string | null> = {};
  try {
    saved = await AsyncStorage.getMany([
      K.AUTH_TOKEN, K.USER, K.COMPANY, K.HOME_FIGURES,
      K.LANDLORD_PORTAL_TOKEN, K.LANDLORD_PORTAL_LANDLORD, K.LANDLORD_PORTAL_COMPANY,
    ]);
  } catch { /* storage unavailable: sign in again */ }

  // A phone can hold a staff session, a landlord portal session, both or neither.
  const token = saved[K.AUTH_TOKEN];
  const user = parse(saved[K.USER]);
  const company = parse(saved[K.COMPANY]);
  const staff = !!(token && user && company);
  if (staff) {
    store.dispatch(setCredentials({ token: token as string, user, company }));
    recallHomeFigures(parse(saved[K.HOME_FIGURES]));
  } else store.dispatch(clearCredentials());

  const portalToken = saved[K.LANDLORD_PORTAL_TOKEN];
  const landlord = parse(saved[K.LANDLORD_PORTAL_LANDLORD]);
  const portal = !!(portalToken && landlord);
  store.dispatch(portal
    ? setLandlordPortalCredentials({ token: portalToken as string, landlord, company: parse(saved[K.LANDLORD_PORTAL_COMPANY]) })
    : clearLandlordPortalCredentials());

  return { locked: await shouldLock(staff || portal).catch(() => false) };
};

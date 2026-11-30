import { Linking, Platform } from 'react-native';
import SpInAppUpdates from 'sp-react-native-in-app-updates';

const PLAY_STORE_PACKAGE = 'com.milik.mobile';

let client: SpInAppUpdates | null = null;
const getClient = () => {
  if (!client) client = new SpInAppUpdates(__DEV__);
  return client;
};

// Play Core compares this install's versionCode against the Play Store listing for
// whichever track it was installed from. A sideloaded/preview APK with no matching
// Play Store release, or a device without Play Services, safely comes back as "no
// update" (or throws, caught below) rather than a false positive.
export async function isPlayStoreUpdateAvailable(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    const result = await getClient().checkNeedsUpdate();
    return !!result.shouldUpdate;
  } catch {
    return false;
  }
}

export function openPlayStoreListing() {
  const marketUrl = `market://details?id=${PLAY_STORE_PACKAGE}`;
  const webUrl = `https://play.google.com/store/apps/details?id=${PLAY_STORE_PACKAGE}`;
  Linking.openURL(marketUrl).catch(() => {
    Linking.openURL(webUrl).catch(() => {});
  });
}

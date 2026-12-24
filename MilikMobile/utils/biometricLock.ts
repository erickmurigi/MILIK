import * as LocalAuthentication from 'expo-local-authentication';

// The app lock is always on while signed in (see BiometricGate in app/_layout.tsx). It unlocks with
// whatever the phone itself uses — fingerprint, face, or the phone's PIN/pattern. A phone with none of
// those set up can't prove who is holding it, so its only way back in is the Milik password.

/** Whether the phone has any screen lock (fingerprint, face, PIN, pattern) the unlock prompt can use. */
export const canUnlockWithPhone = async (): Promise<boolean> => {
  try {
    const level = await LocalAuthentication.getEnrolledLevelAsync();
    return level !== LocalAuthentication.SecurityLevel.NONE;
  } catch {
    return false;
  }
};

/** Whether a fingerprint or face is set up (for the Settings wording only). */
export const hasBiometrics = async (): Promise<boolean> => {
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

export const authenticateWithBiometrics = async (): Promise<boolean> => {
  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: 'Unlock Milik',
      disableDeviceFallback: false, // the phone's PIN/pattern is offered too
      cancelLabel: 'Cancel',
    });
    return result.success;
  } catch {
    return false;
  }
};

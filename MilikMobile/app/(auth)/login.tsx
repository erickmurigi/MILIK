import { useEffect, useRef, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, ActivityIndicator, Image, Alert, ScrollView, Share,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import type { Href } from 'expo-router';
import { useDispatch } from 'react-redux';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { setCredentials } from '../../redux/slices/authSlice';
import { setLandlordPortalCredentials } from '../../redux/slices/landlordPortalAuthSlice';
import { Colors } from '../../constants/colors';
import { STORAGE_KEYS } from '../../constants';
import api from '../../services/api';
import landlordPortalApi from '../../services/landlordPortalApi';
import { registerForPushNotificationsAsync } from '../../services/pushNotifications';

// A Milik admin's trusted-device token (30 days without a 2FA code), one per email — same
// storage key shape as the web app's `milik_2fa_device:<email>` for consistency, though the
// two apps' storages are independent (AsyncStorage vs localStorage), so there's no real
// collision risk to worry about, just a shared naming convention.
const deviceTokenKey = (email: string) => `milik_2fa_device:${email.trim().toLowerCase()}`;
const getTrustedDeviceToken = async (email: string): Promise<string | null> => {
  try { return await AsyncStorage.getItem(deviceTokenKey(email)); } catch { return null; }
};
const saveTrustedDeviceToken = async (email: string, token?: string | null) => {
  if (!token) return;
  try { await AsyncStorage.setItem(deviceTokenKey(email), token); } catch { /* storage blocked */ }
};

type TwoFactorMode = 'setup' | 'verify';
type SetupData = { secret: string; qrDataUrl: string };

export default function LoginScreen() {
  const router   = useRouter();
  const dispatch = useDispatch();

  const [mode, setMode] = useState<'staff' | 'landlord'>('staff');

  const [email,    setEmail]    = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading,  setLoading]  = useState(false);

  const [companyCode,  setCompanyCode]  = useState('');
  const [landlordCode, setLandlordCode] = useState('');
  const [landlordPassword, setLandlordPassword] = useState('');
  const [showLandlordPassword, setShowLandlordPassword] = useState(false);

  // ── Admin two-factor step (only ever triggered for Milik admin accounts with 2FA
  // enforced — mirrors MilikClient's TwoFactorStep.jsx against the same /auth/2fa/* routes) ──
  const [twoFactor, setTwoFactor] = useState<{ mode: TwoFactorMode; challengeToken: string } | null>(null);
  const [setupData, setSetupData] = useState<SetupData | null>(null);
  const [tfCode, setTfCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [trustDevice, setTrustDevice] = useState(true);
  const [tfBusy, setTfBusy] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [codesSaved, setCodesSaved] = useState(false);
  const tfEmailRef = useRef('');
  const pendingLoginRef = useRef<any>(null);

  useEffect(() => {
    if (!twoFactor || twoFactor.mode !== 'setup') return;
    let alive = true;
    api.post('/auth/2fa/setup', { challengeToken: twoFactor.challengeToken })
      .then(({ data }) => { if (alive) setSetupData({ secret: data.secret, qrDataUrl: data.qrDataUrl }); })
      .catch((err) => {
        if (!alive) return;
        Alert.alert('Could not start setup', err?.response?.data?.message || 'Sign in again.');
        setTwoFactor(null);
      });
    return () => { alive = false; };
  }, [twoFactor]);

  // Shared tail end of every successful sign-in (password-only, or after a 2FA step) —
  // identical handling whether the token came straight from /auth/login or from
  // /auth/2fa/verify|enable, since both return the same { token, user, company } shape.
  const finishLogin = async (data: any) => {
    let { token, user, company } = data;

    if (!company) {
      const lastCompanyId = await AsyncStorage.getItem(STORAGE_KEYS.LAST_COMPANY);
      if (lastCompanyId) {
        try {
          api.defaults.headers.common['Authorization'] = `Bearer ${token}`;
          const switchRes = await api.post('/auth/switch-company', { companyId: lastCompanyId });
          token   = switchRes.data.token;
          user    = switchRes.data.user;
          company = switchRes.data.company;
        } catch (_) {
          // If switch fails, proceed without company
        }
      }
    }

    if (data.deviceToken && tfEmailRef.current) {
      await saveTrustedDeviceToken(tfEmailRef.current, data.deviceToken);
    }

    await AsyncStorage.setItem(STORAGE_KEYS.AUTH_TOKEN, token);
    await AsyncStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
    await AsyncStorage.setItem(STORAGE_KEYS.COMPANY, JSON.stringify(company));
    dispatch(setCredentials({ token, user, company }));
    registerForPushNotificationsAsync();
    router.replace('/(app)/(tabs)');
  };

  const handleLogin = async () => {
    if (!email.trim() || !password.trim()) {
      Alert.alert('Required', 'Please enter your email and password.');
      return;
    }
    setLoading(true);
    try {
      const normalizedEmail = email.trim().toLowerCase();
      tfEmailRef.current = normalizedEmail;
      const deviceToken = await getTrustedDeviceToken(normalizedEmail);
      const { data } = await api.post('/auth/login', {
        email: normalizedEmail,
        password,
        ...(deviceToken ? { deviceToken } : {}),
      });

      if (data?.twoFactor) {
        // Not signed in yet — this Milik admin account still owes an authenticator code
        // (or has never set one up). No token/user/company exist until that step completes.
        setTwoFactor({ mode: data.twoFactor, challengeToken: data.challengeToken });
        return;
      }

      await finishLogin(data);
    } catch (err: any) {
      const apiMsg = err?.response?.data?.message;
      const status  = err?.response?.status;
      const msg = apiMsg
        ? apiMsg
        : status
          ? `Server error ${status}`
          : 'Network error. Check your connection and try again.';
      Alert.alert('Login Failed', msg);
    } finally {
      setLoading(false);
    }
  };

  const cancelTwoFactor = () => {
    setTwoFactor(null);
    setSetupData(null);
    setTfCode('');
    setUseRecovery(false);
    setRecoveryCodes(null);
    setCodesSaved(false);
    setPassword('');
  };

  const submitTwoFactor = async () => {
    if (!twoFactor) return;
    const value = tfCode.trim();
    if (!value) return;
    setTfBusy(true);
    try {
      const url = twoFactor.mode === 'setup' ? '/auth/2fa/enable' : '/auth/2fa/verify';
      const body: Record<string, any> = { challengeToken: twoFactor.challengeToken, trustDevice };
      if (useRecovery) body.recoveryCode = value; else body.code = value;
      const { data } = await api.post(url, body);
      if (data?.recoveryCodes?.length) {
        pendingLoginRef.current = data;
        setRecoveryCodes(data.recoveryCodes);
      } else {
        await finishLogin(data);
      }
    } catch (err: any) {
      const msg = err?.response?.data?.message || 'That code did not work.';
      Alert.alert('Incorrect Code', msg);
      setTfCode('');
    } finally {
      setTfBusy(false);
    }
  };

  const continueAfterRecoveryCodes = async () => {
    const pending = pendingLoginRef.current;
    if (pending) await finishLogin(pending);
  };

  const shareRecoveryCodes = async () => {
    if (!recoveryCodes) return;
    const text = `Milik recovery codes for ${tfEmailRef.current}\nEach code works once. Keep them somewhere safe.\n\n${recoveryCodes.join('\n')}\n`;
    try { await Share.share({ message: text }); } catch { /* user dismissed */ }
  };

  const handleLandlordLogin = async () => {
    if (!companyCode.trim() || !landlordCode.trim() || !landlordPassword.trim()) {
      Alert.alert('Required', 'Please enter the company code, landlord code, and password.');
      return;
    }
    setLoading(true);
    try {
      const { data } = await landlordPortalApi.post('/landlord-portal/auth/login', {
        companyCode:  companyCode.trim().toUpperCase(),
        landlordCode: landlordCode.trim(),
        password:     landlordPassword,
      });
      await AsyncStorage.setItem(STORAGE_KEYS.LANDLORD_PORTAL_TOKEN, data.token);
      await AsyncStorage.setItem(STORAGE_KEYS.LANDLORD_PORTAL_LANDLORD, JSON.stringify(data.landlord));
      await AsyncStorage.setItem(STORAGE_KEYS.LANDLORD_PORTAL_COMPANY, JSON.stringify(data.company));
      dispatch(setLandlordPortalCredentials({ token: data.token, landlord: data.landlord, company: data.company }));
      router.replace('/(landlord-portal)' as Href);
    } catch (err: any) {
      const msg = err?.response?.data?.message || 'Login failed. Please check your credentials.';
      Alert.alert('Login Failed', msg);
    } finally {
      setLoading(false);
    }
  };

  const renderTwoFactor = () => {
    if (!twoFactor) return null;

    if (recoveryCodes) {
      return (
        <View style={styles.form}>
          <View style={styles.tfEyebrowRow}>
            <Ionicons name="shield-checkmark-outline" size={14} color="#F85A00" />
            <Text style={styles.eyebrow}>Milik admin security</Text>
          </View>
          <Text style={styles.formTitle}>Save your recovery codes</Text>
          <Text style={styles.formSubtitle}>
            If you lose your phone, sign in with one of these codes. Each works once. They won't be shown again.
          </Text>
          <View style={styles.codesBox}>
            {recoveryCodes.map((c) => <Text key={c} style={styles.codeText}>{c}</Text>)}
          </View>
          <TouchableOpacity style={styles.shareBtn} onPress={shareRecoveryCodes} activeOpacity={0.85}>
            <Ionicons name="share-outline" size={16} color={Colors.primary} />
            <Text style={styles.shareBtnText}>Share / Save Codes</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.checkboxRow}
            onPress={() => setCodesSaved((v) => !v)}
            activeOpacity={0.8}
          >
            <Ionicons name={codesSaved ? 'checkbox' : 'square-outline'} size={20} color={Colors.primary} />
            <Text style={styles.checkboxLabel}>I've saved my recovery codes</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.btn, !codesSaved && styles.btnDisabled]}
            onPress={continueAfterRecoveryCodes}
            disabled={!codesSaved}
            activeOpacity={0.85}
          >
            <Text style={styles.btnText}>Continue to Milik</Text>
          </TouchableOpacity>
        </View>
      );
    }

    const canSubmit = useRecovery ? tfCode.trim().length > 0 : tfCode.trim().length === 6;

    return (
      <View style={styles.form}>
        <View style={styles.tfEyebrowRow}>
          <Ionicons name="shield-checkmark-outline" size={14} color="#F85A00" />
          <Text style={styles.eyebrow}>Milik admin security</Text>
        </View>
        <Text style={styles.formTitle}>{twoFactor.mode === 'setup' ? 'Set up two-factor sign-in' : 'Enter your code'}</Text>

        {twoFactor.mode === 'setup' ? (
          <>
            <Text style={styles.formSubtitle}>
              Install Google Authenticator, Microsoft Authenticator or Authy, add an account, and scan this code.
            </Text>
            <View style={styles.qrBox}>
              {setupData?.qrDataUrl
                ? <Image source={{ uri: setupData.qrDataUrl }} style={styles.qrImage} resizeMode="contain" />
                : <ActivityIndicator color={Colors.primary} />}
            </View>
            {setupData?.secret && (
              <Text style={styles.secretText}>
                Can't scan? Enter this key: {setupData.secret.replace(/(.{4})/g, '$1 ').trim()}
              </Text>
            )}
          </>
        ) : (
          <Text style={styles.formSubtitle}>
            {useRecovery ? 'Type one of your saved recovery codes.' : 'Open your authenticator app and type the 6-digit code for Milik.'}
          </Text>
        )}

        <View style={styles.field}>
          <TextInput
            style={styles.codeInput}
            value={tfCode}
            onChangeText={(v) => setTfCode(useRecovery ? v : v.replace(/\D/g, '').slice(0, 6))}
            keyboardType={useRecovery ? 'default' : 'number-pad'}
            autoComplete="one-time-code"
            placeholder={useRecovery ? 'xxxx-xxxx' : '6-digit code'}
            placeholderTextColor={Colors.textMuted}
            editable={!tfBusy && (twoFactor.mode !== 'setup' || !!setupData)}
            autoFocus
          />
        </View>

        <TouchableOpacity
          style={styles.checkboxRow}
          onPress={() => setTrustDevice((v) => !v)}
          activeOpacity={0.8}
        >
          <Ionicons name={trustDevice ? 'checkbox' : 'square-outline'} size={20} color={Colors.primary} />
          <Text style={styles.checkboxLabel}>Trust this device for 30 days</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.btn, (tfBusy || !canSubmit) && styles.btnDisabled]}
          onPress={submitTwoFactor}
          disabled={tfBusy || !canSubmit}
          activeOpacity={0.85}
        >
          {tfBusy
            ? <ActivityIndicator color={Colors.white} />
            : <Text style={styles.btnText}>{twoFactor.mode === 'setup' ? 'Turn on and sign in' : 'Sign In'}</Text>}
        </TouchableOpacity>

        <View style={styles.tfFooterRow}>
          <TouchableOpacity onPress={cancelTwoFactor}>
            <Text style={styles.tfFooterLink}>Back</Text>
          </TouchableOpacity>
          {twoFactor.mode === 'verify' && (
            <TouchableOpacity onPress={() => { setUseRecovery((v) => !v); setTfCode(''); }}>
              <Text style={styles.tfFooterLink}>
                {useRecovery ? 'Use authenticator code' : 'Lost your phone? Use a recovery code'}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    );
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.logoCard}>
            <Image source={require('../../assets/milik-logo-trim.png')} style={styles.logo} resizeMode="contain" />
          </View>
        </View>

        {twoFactor ? renderTwoFactor() : (
          <View style={styles.form}>
            <View style={styles.modeToggle}>
              <TouchableOpacity
                style={[styles.modeBtn, mode === 'staff' && styles.modeBtnActive]}
                onPress={() => setMode('staff')}
                activeOpacity={0.85}
              >
                <Text style={[styles.modeBtnText, mode === 'staff' && styles.modeBtnTextActive]}>Staff</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modeBtn, mode === 'landlord' && styles.modeBtnActive]}
                onPress={() => setMode('landlord')}
                activeOpacity={0.85}
              >
                <Text style={[styles.modeBtnText, mode === 'landlord' && styles.modeBtnTextActive]}>Landlord</Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.eyebrow}>{mode === 'staff' ? 'Existing user sign in' : 'Landlord portal'}</Text>
            <Text style={styles.formTitle}>Welcome back</Text>
            <Text style={styles.formSubtitle}>
              {mode === 'staff' ? 'Sign in to continue to your workspace.' : 'Sign in to view your statements and payouts.'}
            </Text>

            {mode === 'staff' ? (
              <>
                <View style={styles.field}>
                  <Text style={styles.label}>Email</Text>
                  <View style={styles.inputWrap}>
                    <Ionicons name="mail-outline" size={18} color={Colors.textMuted} style={styles.inputIcon} />
                    <TextInput
                      style={styles.input}
                      value={email}
                      onChangeText={setEmail}
                      placeholder="you@company.com"
                      placeholderTextColor={Colors.textMuted}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoComplete="email"
                      textContentType="emailAddress"
                      importantForAutofill="yes"
                      editable={!loading}
                    />
                  </View>
                </View>

                <View style={styles.field}>
                  <Text style={styles.label}>Password</Text>
                  <View style={styles.inputWrap}>
                    <Ionicons name="lock-closed-outline" size={18} color={Colors.textMuted} style={styles.inputIcon} />
                    <TextInput
                      style={[styles.input, styles.inputWithToggle]}
                      value={password}
                      onChangeText={setPassword}
                      placeholder="Enter your password"
                      placeholderTextColor={Colors.textMuted}
                      secureTextEntry={!showPassword}
                      autoComplete="current-password"
                      textContentType="password"
                      importantForAutofill="yes"
                      editable={!loading}
                    />
                    <TouchableOpacity
                      style={styles.eyeBtn}
                      onPress={() => setShowPassword((v) => !v)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={18} color={Colors.textMuted} />
                    </TouchableOpacity>
                  </View>
                </View>
              </>
            ) : (
              <>
                <View style={styles.field}>
                  <Text style={styles.label}>Company Code</Text>
                  <View style={styles.inputWrap}>
                    <Ionicons name="business-outline" size={18} color={Colors.textMuted} style={styles.inputIcon} />
                    <TextInput
                      style={styles.input}
                      value={companyCode}
                      onChangeText={setCompanyCode}
                      placeholder="e.g. MILIK"
                      placeholderTextColor={Colors.textMuted}
                      autoCapitalize="characters"
                      autoCorrect={false}
                      autoComplete="organization"
                      editable={!loading}
                    />
                  </View>
                </View>

                <View style={styles.field}>
                  <Text style={styles.label}>Landlord Code</Text>
                  <View style={styles.inputWrap}>
                    <Ionicons name="person-outline" size={18} color={Colors.textMuted} style={styles.inputIcon} />
                    <TextInput
                      style={styles.input}
                      value={landlordCode}
                      onChangeText={setLandlordCode}
                      placeholder="e.g. LL001"
                      placeholderTextColor={Colors.textMuted}
                      autoCapitalize="characters"
                      autoCorrect={false}
                      autoComplete="username"
                      editable={!loading}
                    />
                  </View>
                </View>

                <View style={styles.field}>
                  <Text style={styles.label}>Password</Text>
                  <View style={styles.inputWrap}>
                    <Ionicons name="lock-closed-outline" size={18} color={Colors.textMuted} style={styles.inputIcon} />
                    <TextInput
                      style={[styles.input, styles.inputWithToggle]}
                      value={landlordPassword}
                      onChangeText={setLandlordPassword}
                      placeholder="Enter your password"
                      placeholderTextColor={Colors.textMuted}
                      secureTextEntry={!showLandlordPassword}
                      autoComplete="current-password"
                      textContentType="password"
                      importantForAutofill="yes"
                      editable={!loading}
                    />
                    <TouchableOpacity
                      style={styles.eyeBtn}
                      onPress={() => setShowLandlordPassword((v) => !v)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Ionicons name={showLandlordPassword ? 'eye-off-outline' : 'eye-outline'} size={18} color={Colors.textMuted} />
                    </TouchableOpacity>
                  </View>
                </View>
              </>
            )}

            <TouchableOpacity
              style={[styles.btn, loading && styles.btnDisabled]}
              onPress={mode === 'staff' ? handleLogin : handleLandlordLogin}
              disabled={loading}
              activeOpacity={0.85}
            >
              {loading
                ? <ActivityIndicator color={Colors.white} />
                : (
                  <>
                    <Text style={styles.btnText}>Sign In</Text>
                    <Ionicons name="arrow-forward" size={17} color={Colors.white} />
                  </>
                )}
            </TouchableOpacity>
          </View>
        )}

        <Text style={styles.footer}>© {new Date().getFullYear()} Milik System · milikproperty.com</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.primary,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'space-between',
    paddingHorizontal: 28,
    paddingTop: 72,
    paddingBottom: 32,
  },
  header: {
    alignItems: 'center',
  },
  logoCard: {
    backgroundColor: Colors.white,
    borderRadius: 18,
    paddingHorizontal: 22,
    paddingVertical: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.22,
    shadowRadius: 20,
    elevation: 10,
  },
  logo: {
    width: 200,
    height: 46,
  },
  form: {
    backgroundColor: Colors.white,
    borderRadius: 24,
    padding: 24,
    gap: 16,
    marginTop: 36,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.15,
    shadowRadius: 24,
    elevation: 12,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: '800',
    color: '#F85A00',
    textTransform: 'uppercase',
    letterSpacing: 1.1,
  },
  tfEyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: -4,
  },
  formTitle: {
    fontSize: 24,
    fontWeight: '800',
    color: Colors.text,
  },
  formSubtitle: {
    fontSize: 13,
    fontWeight: '500',
    color: Colors.textMuted,
    marginBottom: 4,
  },
  modeToggle: {
    flexDirection: 'row',
    backgroundColor: Colors.background,
    borderRadius: 10,
    padding: 3,
    marginBottom: 4,
  },
  modeBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  modeBtnActive: {
    backgroundColor: Colors.primary,
  },
  modeBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  modeBtnTextActive: {
    color: Colors.white,
  },
  field: {
    gap: 6,
  },
  label: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.text,
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 50,
    borderWidth: 1.5,
    borderColor: Colors.border,
    borderRadius: 12,
    backgroundColor: Colors.background,
    paddingHorizontal: 12,
  },
  inputIcon: {
    marginRight: 8,
  },
  input: {
    flex: 1,
    height: '100%',
    fontSize: 15,
    color: Colors.text,
  },
  inputWithToggle: {
    paddingRight: 4,
  },
  eyeBtn: {
    padding: 4,
    marginLeft: 4,
  },
  btn: {
    flexDirection: 'row',
    height: 52,
    backgroundColor: Colors.primary,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 4,
  },
  btnDisabled: {
    opacity: 0.6,
  },
  btnText: {
    color: Colors.white,
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  footer: {
    textAlign: 'center',
    fontSize: 11,
    color: 'rgba(255,255,255,0.4)',
    marginTop: 20,
  },
  codeInput: {
    height: 56,
    borderWidth: 1.5,
    borderColor: Colors.border,
    borderRadius: 12,
    backgroundColor: Colors.background,
    textAlign: 'center',
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: 6,
    color: Colors.text,
  },
  qrBox: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.background,
    borderRadius: 12,
    paddingVertical: 16,
  },
  qrImage: {
    width: 180,
    height: 180,
  },
  secretText: {
    fontSize: 11,
    color: Colors.textMuted,
    textAlign: 'center',
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  checkboxLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.text,
    flexShrink: 1,
  },
  tfFooterRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  tfFooterLink: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.primary,
  },
  codesBox: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    backgroundColor: Colors.background,
    borderRadius: 12,
    padding: 14,
  },
  codeText: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.text,
    width: '47%',
  },
  shareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 44,
    borderWidth: 1.5,
    borderColor: Colors.border,
    borderRadius: 12,
  },
  shareBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.primary,
  },
});

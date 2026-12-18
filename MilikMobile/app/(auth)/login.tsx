import { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, KeyboardAvoidingView, Platform, ActivityIndicator, Image, ScrollView, Share } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import type { Href } from 'expo-router';
import { useDispatch } from 'react-redux';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { setCredentials } from '../../redux/slices/authSlice';
import { setLandlordPortalCredentials } from '../../redux/slices/landlordPortalAuthSlice';
import { Button, theme } from '../../components/milik';
import { STORAGE_KEYS } from '../../constants';
import api from '../../services/api';
import landlordPortalApi from '../../services/landlordPortalApi';
import { registerForPushNotificationsAsync } from '../../services/pushNotifications';
import { milikAlert } from '../../components/milik/dialog';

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
        milikAlert('Could not start setup', err?.response?.data?.message || 'Sign in again.');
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
      milikAlert('Required', 'Please enter your email and password.');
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
      milikAlert('Sign-in failed', msg);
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
      milikAlert('Incorrect code', msg);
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
      milikAlert('Required', 'Please enter the company code, landlord code, and password.');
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
      milikAlert('Sign-in failed', msg);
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
            <Ionicons name="shield-checkmark-outline" size={14} color={theme.color.accent} />
            <Text style={styles.eyebrow}>Milik admin security</Text>
          </View>
          <Text style={styles.formTitle}>Save your recovery codes</Text>
          <Text style={styles.formSubtitle}>
            If you lose your phone, sign in with one of these codes. Each works once. They won't be shown again.
          </Text>
          <View style={styles.codesBox}>
            {recoveryCodes.map((c) => <Text key={c} style={styles.codeText}>{c}</Text>)}
          </View>
          <Button title="Share or save codes" variant="outline" icon="share-outline" onPress={shareRecoveryCodes} />
          <Pressable
            style={styles.checkboxRow}
            onPress={() => setCodesSaved((v) => !v)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: codesSaved }}
          >
            <Ionicons name={codesSaved ? 'checkbox' : 'square-outline'} size={20} color={theme.color.primary} />
            <Text style={styles.checkboxLabel}>I've saved my recovery codes</Text>
          </Pressable>
          <Button title="Continue to Milik" disabled={!codesSaved} onPress={continueAfterRecoveryCodes} style={styles.btn} />
        </View>
      );
    }

    const canSubmit = useRecovery ? tfCode.trim().length > 0 : tfCode.trim().length === 6;

    return (
      <View style={styles.form}>
        <View style={styles.tfEyebrowRow}>
          <Ionicons name="shield-checkmark-outline" size={14} color={theme.color.accent} />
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
                : <ActivityIndicator color={theme.color.primary} />}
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
            placeholderTextColor={theme.color.placeholder}
            editable={!tfBusy && (twoFactor.mode !== 'setup' || !!setupData)}
            autoFocus
          />
        </View>

        <Pressable
          style={styles.checkboxRow}
          onPress={() => setTrustDevice((v) => !v)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: trustDevice }}
        >
          <Ionicons name={trustDevice ? 'checkbox' : 'square-outline'} size={20} color={theme.color.primary} />
          <Text style={styles.checkboxLabel}>Trust this device for 30 days</Text>
        </Pressable>

        <Button
          title={twoFactor.mode === 'setup' ? 'Turn on and sign in' : 'Sign in'}
          loading={tfBusy}
          disabled={!canSubmit}
          onPress={submitTwoFactor}
          style={styles.btn}
        />

        <View style={styles.tfFooterRow}>
          <Pressable onPress={cancelTwoFactor} hitSlop={10} style={styles.linkBtn} accessibilityRole="button">
            <Text style={styles.tfFooterLink}>Back</Text>
          </Pressable>
          {twoFactor.mode === 'verify' && (
            <Pressable onPress={() => { setUseRecovery((v) => !v); setTfCode(''); }} hitSlop={10} style={styles.linkBtn} accessibilityRole="button">
              <Text style={styles.tfFooterLink}>
                {useRecovery ? 'Use authenticator code' : 'Lost your phone? Use a recovery code'}
              </Text>
            </Pressable>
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
              <Pressable
                style={[styles.modeBtn, mode === 'staff' && styles.modeBtnActive]}
                onPress={() => setMode('staff')}
                accessibilityRole="tab"
                accessibilityState={{ selected: mode === 'staff' }}
              >
                <Text style={[styles.modeBtnText, mode === 'staff' && styles.modeBtnTextActive]}>Staff</Text>
              </Pressable>
              <Pressable
                style={[styles.modeBtn, mode === 'landlord' && styles.modeBtnActive]}
                onPress={() => setMode('landlord')}
                accessibilityRole="tab"
                accessibilityState={{ selected: mode === 'landlord' }}
              >
                <Text style={[styles.modeBtnText, mode === 'landlord' && styles.modeBtnTextActive]}>Landlord</Text>
              </Pressable>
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
                    <Ionicons name="mail-outline" size={18} color={theme.color.textFaint} style={styles.inputIcon} />
                    <TextInput
                      style={styles.input}
                      value={email}
                      onChangeText={setEmail}
                      placeholder="you@company.com"
                      placeholderTextColor={theme.color.placeholder}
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
                    <Ionicons name="lock-closed-outline" size={18} color={theme.color.textFaint} style={styles.inputIcon} />
                    <TextInput
                      style={[styles.input, styles.inputWithToggle]}
                      value={password}
                      onChangeText={setPassword}
                      placeholder="Enter your password"
                      placeholderTextColor={theme.color.placeholder}
                      secureTextEntry={!showPassword}
                      autoComplete="current-password"
                      textContentType="password"
                      importantForAutofill="yes"
                      editable={!loading}
                    />
                    <Pressable
                      style={styles.eyeBtn}
                      onPress={() => setShowPassword((v) => !v)}
                      hitSlop={10}
                      accessibilityRole="button"
                      accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                    >
                      <Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={18} color={theme.color.textMuted} />
                    </Pressable>
                  </View>
                </View>
              </>
            ) : (
              <>
                <View style={styles.field}>
                  <Text style={styles.label}>Company code</Text>
                  <View style={styles.inputWrap}>
                    <Ionicons name="business-outline" size={18} color={theme.color.textFaint} style={styles.inputIcon} />
                    <TextInput
                      style={styles.input}
                      value={companyCode}
                      onChangeText={setCompanyCode}
                      placeholder="e.g. MILIK"
                      placeholderTextColor={theme.color.placeholder}
                      autoCapitalize="characters"
                      autoCorrect={false}
                      autoComplete="organization"
                      editable={!loading}
                    />
                  </View>
                </View>

                <View style={styles.field}>
                  <Text style={styles.label}>Landlord code</Text>
                  <View style={styles.inputWrap}>
                    <Ionicons name="person-outline" size={18} color={theme.color.textFaint} style={styles.inputIcon} />
                    <TextInput
                      style={styles.input}
                      value={landlordCode}
                      onChangeText={setLandlordCode}
                      placeholder="e.g. LL001"
                      placeholderTextColor={theme.color.placeholder}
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
                    <Ionicons name="lock-closed-outline" size={18} color={theme.color.textFaint} style={styles.inputIcon} />
                    <TextInput
                      style={[styles.input, styles.inputWithToggle]}
                      value={landlordPassword}
                      onChangeText={setLandlordPassword}
                      placeholder="Enter your password"
                      placeholderTextColor={theme.color.placeholder}
                      secureTextEntry={!showLandlordPassword}
                      autoComplete="current-password"
                      textContentType="password"
                      importantForAutofill="yes"
                      editable={!loading}
                    />
                    <Pressable
                      style={styles.eyeBtn}
                      onPress={() => setShowLandlordPassword((v) => !v)}
                      hitSlop={10}
                      accessibilityRole="button"
                      accessibilityLabel={showLandlordPassword ? 'Hide password' : 'Show password'}
                    >
                      <Ionicons name={showLandlordPassword ? 'eye-off-outline' : 'eye-outline'} size={18} color={theme.color.textMuted} />
                    </Pressable>
                  </View>
                </View>
              </>
            )}

            <Button
              title="Sign in"
              icon="log-in-outline"
              loading={loading}
              onPress={mode === 'staff' ? handleLogin : handleLandlordLogin}
              style={styles.btn}
            />
          </View>
        )}

        <Text style={styles.footer}>© {new Date().getFullYear()} Milik System · milikproperty.com</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const { color, radius, space } = theme;
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: color.primary },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'space-between',
    paddingHorizontal: space.xxl,
    paddingTop: 72,
    paddingBottom: 32,
  },
  header:   { alignItems: 'center' },
  logoCard: { backgroundColor: '#fff', borderRadius: radius.lg, paddingHorizontal: 22, paddingVertical: 14 },
  logo:     { width: 200, height: 46 },
  form: {
    backgroundColor: color.surface,
    borderRadius: radius.lg,
    borderTopWidth: 3,
    borderTopColor: color.accent,
    padding: space.xxl,
    gap: space.lg,
    marginTop: 36,
  },
  eyebrow:      { ...theme.type.overline, color: color.accent },
  tfEyebrowRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: -4 },
  formTitle:    { ...theme.type.display, fontSize: 24 },
  formSubtitle: { fontSize: 13, fontWeight: '500', color: color.textMuted, marginBottom: 4, lineHeight: 19 },

  modeToggle:        { flexDirection: 'row', borderWidth: 1, borderColor: color.border, borderRadius: radius.sm, overflow: 'hidden', marginBottom: 4 },
  modeBtn:           { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', backgroundColor: color.surface },
  modeBtnActive:     { backgroundColor: color.primary },
  modeBtnText:       { fontSize: 13, fontWeight: '700', color: color.textSecondary },
  modeBtnTextActive: { color: '#fff' },

  field: { gap: 6 },
  label: { fontSize: 12.5, fontWeight: '700', color: color.text },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 48,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: radius.sm,
    backgroundColor: color.surface,
    paddingHorizontal: space.md,
  },
  inputIcon:       { marginRight: space.sm },
  input:           { flex: 1, height: '100%', fontSize: 15, color: color.text },
  inputWithToggle: { paddingRight: 4 },
  eyeBtn:          { minWidth: 32, minHeight: 32, alignItems: 'center', justifyContent: 'center', marginLeft: 4 },

  btn:    { height: 50, marginTop: 4 },
  footer: { textAlign: 'center', fontSize: 11, color: 'rgba(255,255,255,0.5)', marginTop: space.xl },

  codeInput: {
    height: 56,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: radius.sm,
    backgroundColor: color.surface,
    textAlign: 'center',
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: 6,
    color: color.text,
    fontVariant: ['tabular-nums'],
  },
  qrBox:      { alignItems: 'center', justifyContent: 'center', backgroundColor: color.surfaceAlt, borderRadius: radius.md, paddingVertical: space.lg },
  qrImage:    { width: 180, height: 180 },
  secretText: { fontSize: 11, color: color.textMuted, textAlign: 'center' },

  checkboxRow:   { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44 },
  checkboxLabel: { fontSize: 13, fontWeight: '600', color: color.text, flexShrink: 1 },
  tfFooterRow:   { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.md },
  linkBtn:       { minHeight: 36, justifyContent: 'center', flexShrink: 1 },
  tfFooterLink:  { fontSize: 13, fontWeight: '700', color: color.primary },
  codesBox: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
    backgroundColor: color.surfaceAlt,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.border,
    padding: 14,
  },
  codeText: { fontSize: 14, fontWeight: '700', color: color.text, width: '47%', fontVariant: ['tabular-nums'] },
});

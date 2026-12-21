import axios from 'axios';

import AsyncStorage from '@react-native-async-storage/async-storage';
import { API_BASE_URL, STORAGE_KEYS } from '../constants';
import { store } from '../redux/store';
import { stopPushNotifications } from './pushSignOut';
import { forgetEverything, noteSaved } from './memory';
import { clearCredentials, setCredentials, setToken } from '../redux/slices/authSlice';
import { milikAlert } from '../components/milik/dialog';

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000,
  headers: { 'Content-Type': 'application/json' },
});

// Attach JWT on every request
api.interceptors.request.use(async (config) => {
  const token = await AsyncStorage.getItem(STORAGE_KEYS.AUTH_TOKEN);
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// Global auth-failure handler — clear storage and let the app redirect to login.
// verifyUser (MilikApi/controllers/verifyToken.js) returns 401 when no token was sent
// at all, but 403 "Token is not valid!" when the token IS present but expired/malformed/
// signed with a stale secret — a 403 was never handled here, so once a token expired the
// app kept re-sending the same dead token on every request forever, showing the same
// "invalid token" error on every module with no way out short of a manual logout. Other
// legitimate 403s (permission denied, module not enabled, etc.) must NOT force a logout,
// so this matches the specific auth-failure messages rather than the status code alone.
const AUTH_FAILURE_MESSAGES = new Set([
  'Token is not valid!',
  'Session has been revoked. Please log in again.',
  'You are not authenticated!',
]);

// Clearing storage alone only takes effect on the next app launch — the (app) route guard redirects to
// login off Redux's live auth.token, so that has to be cleared too for the user to land on the login
// screen immediately instead of staying stuck on the broken screen until they force-close the app.
const endSession = async () => {
  stopPushNotifications();
  try {
    await Promise.all([STORAGE_KEYS.AUTH_TOKEN, STORAGE_KEYS.USER, STORAGE_KEYS.COMPANY, STORAGE_KEYS.HOME_FIGURES]
      .map((key) => AsyncStorage.removeItem(key)));
  } catch (_) {}
  forgetEverything();
  store.dispatch(clearCredentials());
};

// The company was locked by Milik or its licence is suspended: the server refuses every request, so sign
// out and say why, like the web app. Several requests fail together; only the first one shows the message.
let endingLocked = false;
const isCompanyLocked = (err: any): boolean => {
  if (err?.response?.data?.code !== 'COMPANY_LOCKED') return false;
  // Trying to switch to a locked company must not end the session in the company that is still open.
  if (String(err.config?.url || '').startsWith('/auth/switch-company')) return false;
  const token = store.getState().auth.token;
  return !!token && err.config?.headers?.Authorization === `Bearer ${token}`;
};

api.interceptors.response.use(
  (res) => {
    const { method = 'get', url = '' } = res.config;
    if (method.toLowerCase() !== 'get' && !url.startsWith('/push/') && !url.startsWith('/auth/')) noteSaved();
    return res;
  },
  async (err) => {
    const status = err?.response?.status;
    const message = err?.response?.data?.message;
    const isAuthFailure = status === 401 || (status === 403 && AUTH_FAILURE_MESSAGES.has(message));
    if (isAuthFailure) {
      await endSession();
    } else if (isCompanyLocked(err) && !endingLocked) {
      endingLocked = true;
      try { await endSession(); } finally { endingLocked = false; }
      milikAlert('Access suspended', message);
    }
    return Promise.reject(err);
  }
);

// Silent token refresh — the only thing standing between a user and getting logged out
// just because 7 days passed. /auth/refresh (MilikApi/controllers/authController.js) only
// rotates the token once it's within 2 days of expiring, and only on a token that hasn't
// expired YET (jwt.verify throws on an already-expired one, same as any other request) —
// so this has to run proactively, before expiry, not reactively after a 403. It's safe to
// call anytime a token exists: outside that 2-day window the backend just hands the same
// token back unchanged. Call this on launch and whenever the app returns to the foreground
// so an active user's session effectively never expires on its own — only an explicit
// logout, or a genuinely revoked/tampered token, should ever sign them out.
export const refreshAuthToken = async (): Promise<void> => {
  try {
    const token = await AsyncStorage.getItem(STORAGE_KEYS.AUTH_TOKEN);
    if (!token) return;
    const { data } = await api.post('/auth/refresh');
    if (data?.success && data?.token && data.token !== token) {
      await AsyncStorage.setItem(STORAGE_KEYS.AUTH_TOKEN, data.token);
      store.dispatch(setToken(data.token));
    }
  } catch (_) {
    // Transient network failure, or a genuinely dead token — either way, do nothing here.
    // A dead token will surface properly through the response interceptor above on the
    // next real API call; refresh failing on its own is never a reason to log someone out.
  }
};

// The saved company and user otherwise stay as they were at sign-in, so a licence warning, a module turned
// on or off, or a changed right would not show until the next sign-in. Asking also finds a suspended company.
export const refreshAccount = async (): Promise<void> => {
  const before = store.getState().auth;
  if (!before.token || !before.company) return;
  try {
    const { data } = await api.get('/auth/me');
    const { token, user, company } = store.getState().auth;
    const idOf = (c: any) => String(c?._id ?? c?.id ?? '');
    // The server answers for the company last opened on any device; only take it if it is the one open here.
    if (!token || !data?.user || !data?.company || idOf(data.company) !== idOf(company)) return;
    if (JSON.stringify(data.company) === JSON.stringify(company) && JSON.stringify(data.user) === JSON.stringify(user)) return;
    await Promise.all([
      AsyncStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(data.user)),
      AsyncStorage.setItem(STORAGE_KEYS.COMPANY, JSON.stringify(data.company)),
    ]);
    // signed out or switched company while that was being saved
    const now = store.getState().auth;
    if (now.token !== token || idOf(now.company) !== idOf(data.company)) {
      if (!now.token) await Promise.all([STORAGE_KEYS.USER, STORAGE_KEYS.COMPANY].map((key) => AsyncStorage.removeItem(key)));
      return;
    }
    store.dispatch(setCredentials({ token, user: data.user, company: data.company }));
  } catch (_) {
    // No connection: keep what is saved. A suspended company or a dead session is handled above.
  }
};

/** On opening the app and on coming back to it. The token first, so the account is asked for with a live one. */
export const refreshSession = async (): Promise<void> => {
  await refreshAuthToken();
  await refreshAccount();
};

/**
 * Every row of a paged list (e.g. one sale's payments) in the usual `{ data: { data } }` response shape, so a
 * detail screen never quietly stops at the first page. Capped at 25 pages of 200.
 */
export const getAllPages = async (path: string, params: Record<string, unknown> = {}) => {
  const rows: any[] = [];
  for (let page = 1; page <= 25; page += 1) {
    const { data } = await api.get(path, { params: { ...params, page, limit: 200 } });
    rows.push(...(Array.isArray(data?.data) ? data.data : []));
    if (page >= (Number(data?.pages) || 1)) break;
  }
  return { data: { data: rows, total: rows.length } };
};

export default api;

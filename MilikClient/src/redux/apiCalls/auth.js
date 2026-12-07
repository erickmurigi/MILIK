import { adminRequests } from "../../utils/requestMethods";
import { clearClientSessionStorage } from "../../utils/sessionCleanup";
import { clearAllTabCache } from "../../hooks/useTabState";
import { extractList, resolveCompanyFromPayload } from "./shared";

import {
  loginStart,
  loginSuccess,
  loginFailure,
  logoutStart,
  logoutSuccess,
  logoutFailure,
  getCurrentUserStart,
  getCurrentUserSuccess,
  getCurrentUserFailure,
  clearAuth,
} from "../authSlice";

import {
  setCurrentCompany,
  clearCompanyState,
  startCompanySwitch,
  finishCompanySwitch,
  failCompanySwitch,
  getCompanySuccess,
} from "../companiesRedux";
import { resetCompanyScopedState } from "../companyContextActions";

const resetPersistedWorkspaceCache = () => {
  const transientKeys = [
    "app-tabs",
    "active-tab",
  ];
  transientKeys.forEach((key) => {
    try { localStorage.removeItem(key); } catch {}
  });
};

const clearPreLoginSessionArtifacts = () => {
  [
    "milik_token",
    "milik_user",
    "milik_active_company_id",
    "app-tabs",
    "active-tab",
  ].forEach((key) => {
    try {
      localStorage.removeItem(key);
    } catch {
      // no-op
    }
  });
};

const ACCESSIBLE_COMPANIES_CACHE_TTL = 60 * 1000;
let accessibleCompaniesCache = {
  data: null,
  loadedAt: 0,
  promise: null,
};

export const invalidateAccessibleCompaniesCache = () => {
  accessibleCompaniesCache = {
    data: null,
    loadedAt: 0,
    promise: null,
  };
};

// Switch company context
export const switchCompany = (companyId) => async (dispatch) => {
  dispatch(startCompanySwitch(companyId));
  // Clear old company-scoped Redux slices immediately so no stale data
  // lingers in the store while the API call is in flight.
  dispatch(resetCompanyScopedState());

  try {
    const res = await adminRequests.post("/auth/switch-company", { companyId });
    const data = res?.data || {};
    const token = data?.token;
    const user = data?.user || data?.data?.user || null;
    const company =
      resolveCompanyFromPayload(data) ||
      user?.company ||
      data?.company ||
      null;

    invalidateAccessibleCompaniesCache();
    resetPersistedWorkspaceCache();

    if (user) {
      dispatch(loginSuccess({ user, token: token || localStorage.getItem("milik_token") }));
    }

    if (company?._id) {
      dispatch(getCompanySuccess(company));
      localStorage.setItem("milik_active_company_id", company._id);
    } else if (typeof companyId === "string" && companyId) {
      localStorage.setItem("milik_active_company_id", companyId);
      try {
        const companyRes = await adminRequests.get(`/companies/${companyId}`);
        const resolvedCompany = companyRes?.data?.company || companyRes?.data || null;
        if (resolvedCompany?._id) {
          dispatch(getCompanySuccess(resolvedCompany));
        }
      } catch {
        // Keep token/user switch successful even if company re-fetch fails.
      }
    }

    dispatch(finishCompanySwitch());
    return data;
  } catch (err) {
    dispatch(failCompanySwitch());
    throw err;
  }
};

// Accessible companies for current logged-in user (for Start Menu switch company)
export const getAccessibleCompanies = async ({ forceRefresh = false } = {}) => {
  const cacheIsFresh =
    !forceRefresh &&
    Array.isArray(accessibleCompaniesCache.data) &&
    Date.now() - accessibleCompaniesCache.loadedAt < ACCESSIBLE_COMPANIES_CACHE_TTL;

  if (cacheIsFresh) {
    return accessibleCompaniesCache.data;
  }

  if (!forceRefresh && accessibleCompaniesCache.promise) {
    return accessibleCompaniesCache.promise;
  }

  accessibleCompaniesCache.promise = adminRequests
    .get("/auth/accessible-companies")
    .then((res) => {
      const companies = extractList(res.data);
      accessibleCompaniesCache = {
        data: companies,
        loadedAt: Date.now(),
        promise: null,
      };
      return companies;
    })
    .catch((error) => {
      accessibleCompaniesCache = {
        data: null,
        loadedAt: 0,
        promise: null,
      };
      throw error;
    });

  return accessibleCompaniesCache.promise;
};

// Silent JWT token refresh — returns response data on success, null on failure
export const refreshAccessToken = async () => {
  try {
    const res = await adminRequests.post('/auth/refresh');
    return res.data;
  } catch (error) {
    // Distinguish a definitive rejection (refresh token invalid/revoked — 401/403,
    // e.g. blacklisted after logout-elsewhere or a password change) from a transient
    // failure (network blip, 429 rate-limit, 5xx) — only the former should force a
    // logout; retrying/limping along on the latter avoids compounding a rate-limit
    // lockout with an extra redirect cycle.
    const status = error?.response?.status;
    return { token: null, definitivelyInvalid: status === 401 || status === 403 };
  }
};

// A Milik admin's trusted-browser token (30 days without a 2FA code), per email.
const deviceKey = (email) => `milik_2fa_device:${String(email || "").trim().toLowerCase()}`;
export const getTrustedDeviceToken = (email) => {
  try { return localStorage.getItem(deviceKey(email)) || ""; } catch { return ""; }
};
export const saveTrustedDeviceToken = (email, token) => {
  try { if (token) localStorage.setItem(deviceKey(email), token); } catch { /* storage blocked */ }
};

// Stores a signed-in response (password login or the 2FA step) in redux + storage.
export const completeLogin = (data) => async (dispatch) => {
  const { user, token, company } = data || {};
  const resolvedCompany = company?._id ? company : user?.company?._id ? user.company : null;

  invalidateAccessibleCompaniesCache();
  dispatch(clearCompanyState());
  await resetPersistedWorkspaceCache();

  dispatch(loginSuccess({ user, token }));

  if (resolvedCompany?._id) {
    dispatch(setCurrentCompany(resolvedCompany));
    dispatch(getCompanySuccess(resolvedCompany));
    localStorage.setItem('milik_active_company_id', resolvedCompany._id);
  } else {
    localStorage.removeItem('milik_active_company_id');
  }

  return { user, token, company: resolvedCompany };
};

// Resolves { user, token, company } when signed in, or { twoFactor, challengeToken } when a
// Milik admin still owes an authenticator code ("verify") or must set one up ("setup").
export const loginUser = (email, password) => async (dispatch) => {
  dispatch(loginStart());
  try {
    clearPreLoginSessionArtifacts();

    const deviceToken = getTrustedDeviceToken(email);
    const res = await adminRequests.post('/auth/login', {
      email,
      password,
      ...(deviceToken ? { deviceToken } : {}),
    });

    if (res.data?.twoFactor) {
      dispatch(loginFailure()); // not signed in yet; the 2FA step finishes it
      return { twoFactor: res.data.twoFactor, challengeToken: res.data.challengeToken };
    }
    return await dispatch(completeLogin(res.data));
  } catch (err) {
    dispatch(loginFailure());
    throw err;
  }
};

export const logoutUser = () => async (dispatch) => {
  dispatch(logoutStart());
  try {
    // Call logout endpoint
    await adminRequests.post('/auth/logout');

    invalidateAccessibleCompaniesCache();
    dispatch(clearCompanyState());
    clearClientSessionStorage();
    clearAllTabCache();

    dispatch(logoutSuccess());
    return true;
  } catch (err) {
    dispatch(logoutFailure());
    throw err;
  }
};

const POST_LOGOUT_LANDING_KEY = "milik_post_logout_landing";

/**
 * Signing out, from any button: the server ends the session (both tokens), the browser forgets it,
 * and the login page is a fresh page load — so the next sign-in always runs the latest deployed app
 * and nothing of the last session stays in memory.
 */
export const signOut = () => async (dispatch) => {
  try {
    await dispatch(logoutUser());
  } catch {
    clearClientSessionStorage();
    dispatch(clearAuth());
    dispatch(clearCompanyState());
  }
  try { sessionStorage.setItem(POST_LOGOUT_LANDING_KEY, "dashboard"); } catch { /* storage blocked */ }
  window.location.replace("/login");
};

export const getCurrentUser = () => async (dispatch) => {
  dispatch(getCurrentUserStart());
  try {
    const res = await adminRequests.get('/auth/me');
    dispatch(getCurrentUserSuccess(res.data.user));
    return res.data.user;
  } catch (err) {
    dispatch(getCurrentUserFailure());
    throw err;
  }
};

export const registerUser = (userData) => async () => {
  const res = await adminRequests.post('/auth', userData);
  return res.data.user;
};

export const createSuperAdmin = (adminData) => async (dispatch) => {
  dispatch(loginStart());
  try {
    const res = await adminRequests.post('/auth/super-admin', adminData);
    const { user, token } = res.data;

    invalidateAccessibleCompaniesCache();
    dispatch(loginSuccess({ user, token }));
    return { user, token };
  } catch (err) {
    dispatch(loginFailure());
    throw err;
  }
};

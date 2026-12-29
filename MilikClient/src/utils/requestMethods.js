import axios from "axios";
import { clearClientSessionStorage } from "./sessionCleanup";
import { markSessionActivity, hasSessionTimedOut, getEffectiveInactivityTimeoutMs } from "./sessionTimeout";
import { bumpDataVersion } from "./dataVersion";
import { clearDirty } from "./unsavedChanges";
import { restoreAdminSession } from "./viewAsSession";

const STORAGE_KEY = import.meta.env.VITE_STORAGE_KEY || "MilikPropertyManagement2026";
const EXTRA_SESSION_KEYS = ["milik_active_company_id"];

// Use environment variable for API URL
const rawApiBaseUrl = String(import.meta.env.VITE_API_URL || "/api").trim();
const BASE_URL = rawApiBaseUrl.endsWith("/") ? rawApiBaseUrl : `${rawApiBaseUrl}/`;

const shouldSkipAuthHeader = (url = "") => {
  const requestUrl = String(url || "");
  return /(^|\/)auth\/login(?:\?|$)/.test(requestUrl);
};

const clearAuthArtifacts = () => {
  clearClientSessionStorage();

  EXTRA_SESSION_KEYS.forEach((key) => {
    try {
      localStorage.removeItem(key);
    } catch (error) {
      console.warn(`Failed to remove storage key: ${key}`, error);
    }
  });
};

/**
 * Centralized Axios client for MILIK API requests
 * Automatically attaches JWT token from localStorage (Redux persisted auth)
 */
export const adminRequests = axios.create({
  baseURL: BASE_URL,
  headers: {
    "Content-Type": "application/json",
  },
  timeout: 30000, // 30 second timeout
});

// Request interceptor - attach auth token from Redux persisted state
adminRequests.interceptors.request.use(
  (config) => {
    if (shouldSkipAuthHeader(config.url)) {
      if (config.headers) {
        delete config.headers.Authorization;
        delete config.headers.authorization;
      }
      return config;
    }

    // Get token from localStorage (synced by Redux auth on login/logout)
    const token = localStorage.getItem("milik_token");
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }

    // a call can target another company explicitly (System Admin acting on the licence provider)
    const explicitCompanyId = config.headers?.["x-company-id"];
    const activeCompanyId = explicitCompanyId || localStorage.getItem("milik_active_company_id");
    if (activeCompanyId) {
      config.headers["x-active-company-id"] = activeCompanyId;
      config.headers["x-company-id"] = activeCompanyId;
    }

    // Let axios set Content-Type automatically for FormData (multipart/form-data with boundary)
    if (config.data instanceof FormData) {
      delete config.headers["Content-Type"];
    }

    // Extend session on user-initiated requests. Skips GETs (background polls shouldn't
    // keep an abandoned session alive) and the silent token refresh (it fires on page load).
    // Never revives a session already past its limit (e.g. a page sending data as it reopens).
    if (
      token && String(config.method || '').toUpperCase() !== 'GET' && !/(^|\/)auth\/refresh(?:\?|$)/.test(String(config.url || ''))
      && !hasSessionTimedOut(Date.now(), getEffectiveInactivityTimeoutMs(window.location.pathname))
    ) {
      markSessionActivity();
    }

    return config;
  },
  (error) => Promise.reject(error)
);

// A page mount can fire several parallel authenticated requests at once (each widget
// fetches its own data). If the token has gone bad, all of them 401 in the same tick —
// without this guard each one independently re-assigns window.location.href, which is
// what shows up as the page visibly flickering/reloading several times in a row before
// it actually navigates away.
let redirectingToLogin = false;

// Dangerous Milik-admin actions answer 403 STEP_UP_REQUIRED until an authenticator code is
// confirmed. A mounted <StepUpPrompt> registers here; the failed request waits for it and is
// retried once. Parallel requests share the one open prompt.
let stepUpHandler = null;
let pendingStepUp = null;
export const registerStepUpHandler = (fn) => {
  stepUpHandler = fn;
  return () => { if (stepUpHandler === fn) stepUpHandler = null; };
};
const askForStepUp = (details) => {
  if (!pendingStepUp) {
    pendingStepUp = Promise.resolve(stepUpHandler(details)).finally(() => { pendingStepUp = null; });
  }
  return pendingStepUp;
};

// Response interceptor - handle common errors
// Writes that never change business data (token refresh, login, notification read-marks, previews)
// must not invalidate the cached list views, or a periodic token refresh would defeat the cache.
const NON_DATA_WRITE = /^\/?(auth|notifications|push)(\/|$)|\/preview$|\/pos\/pins\/verify$/;
const isWrite = (config) => {
  if (!config?.method || config.method.toLowerCase() === "get") return false;
  const path = String(config.url || "").split("?")[0];
  return !NON_DATA_WRITE.test(path);
};

adminRequests.interceptors.response.use(
  (response) => {
    if (isWrite(response.config)) {
      bumpDataVersion();
      // saved: the page on screen no longer holds unsaved edits
      clearDirty(window.location.pathname);
    }
    return response;
  },
  (error) => {
    // a failed write may still have changed something (partial bulk results), so count it too
    if (isWrite(error?.config)) bumpDataVersion();
    // a request the page cancelled itself (tab switch / newer filter) is not an error
    if (axios.isCancel(error)) return Promise.reject(error);
    if (
      error.response?.status === 403 &&
      error.response?.data?.code === "STEP_UP_REQUIRED" &&
      stepUpHandler &&
      error.config &&
      !error.config._stepUpRetried
    ) {
      return askForStepUp(error.response.data).then((confirmed) =>
        confirmed ? adminRequests({ ...error.config, _stepUpRetried: true }) : Promise.reject(error)
      );
    }
    if (error.response) {
      // Server responded with error status
      switch (error.response.status) {
        case 401:
        case 403: {
          const responseMessage = String(
            error.response?.data?.message || error.response?.data?.error || error.message || ""
          );
          const isAuthFailure =
            error.response.status === 401 ||
            /token is not valid|not authenticated/i.test(responseMessage);

          const authSelfUrl = error.config?.url || "";
          const isAuthSelfEndpoint =
            authSelfUrl.includes("/auth/login") ||
            authSelfUrl.includes("/auth/refresh") ||
            authSelfUrl.includes("/auth/2fa/") ||
            authSelfUrl.includes("/admin-security/step-up");
          // a support view-as session that the server no longer accepts: back to the admin's own session
          const inViewAs = (() => { try { return Boolean(localStorage.getItem("milik_view_as_return")); } catch { return false; } })();
          if (inViewAs && (isAuthFailure || error.response?.data?.code === "COMPANY_LOCKED") && !isAuthSelfEndpoint) {
            if (!redirectingToLogin) {
              redirectingToLogin = true;
              restoreAdminSession("The view-as session ended.");
            }
            break;
          }
          // company locked (by Milik, or licence suspended): sign out and show why on the login page
          if (error.response?.data?.code === "COMPANY_LOCKED" && !isAuthSelfEndpoint) {
            if (!redirectingToLogin) {
              redirectingToLogin = true;
              try { sessionStorage.setItem("milik_login_notice", responseMessage); } catch { /* storage blocked */ }
              clearAuthArtifacts();
              window.location.href = "/login";
            }
            break;
          }
          if (isAuthFailure && !isAuthSelfEndpoint) {
            if (!redirectingToLogin) {
              redirectingToLogin = true;
              clearAuthArtifacts();
              window.location.href = "/login";
            }
          } else if (error.response.status === 403) {
            console.error(
              "Access forbidden:",
              error.response?.data?.error || error.response?.data?.message || error.message
            );
          }
          break;
        }
        case 404:
          console.error(
            "Resource not found:",
            error.response?.data?.error || error.response?.data?.message || error.message
          );
          break;
        case 500:
          console.error(
            "Server error:",
            error.response?.data?.error || error.response?.data?.message || error.message
          );
          break;
        default:
          console.error("API Error:", JSON.stringify(error.response.data, null, 2));
      }
    } else if (error.request) {
      // Request made but no response received
      console.error("Network error - no response received");
    } else {
      // Something else happened
      console.error("Request error:", error.message);
    }

    return Promise.reject(error);
  }
);

// Shared error-message extractor for UI code (toasts, inline errors). The API's error
// responses aren't consistently shaped across every endpoint — most use { message }, some
// older ones use { error } — so this checks both, matching what the response interceptor
// above already logs internally, before falling back to axios's own error.message or a
// caller-supplied default.
export const getErrorMessage = (error, fallback = "Something went wrong. Please try again.") =>
  error?.response?.data?.message || error?.response?.data?.error || error?.message || fallback;

export { STORAGE_KEY };

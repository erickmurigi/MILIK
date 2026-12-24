export const SESSION_LAST_ACTIVITY_KEY = "milik_last_activity_at";
// Why the last sign-out happened, shared so every open tab can show it (see useInactivityLogout).
export const SIGNOUT_BROADCAST_KEY = "milik_signout_broadcast";
// Default timeout for modules with no shorter tier of their own (currently: Car Wash only —
// a lower-risk, high-throughput, till-side module where frequent re-logins would be disruptive).
export const INACTIVITY_TIMEOUT_MS = 60 * 60 * 1000; // 60 minutes
// Every other module (Financial, Property Management, Property Sales, HR, Inventory, Settings,
// bank/M-Pesa credential screens, ...) moves real money or sensitive credentials, so it gets the
// shorter, bank-app-style timeout instead — same idea QuickBooks/most banking platforms use: the
// SESSION is one global thing (one token), but how fast it expires depends on where you currently
// are, not a true independent per-module logout (which isn't meaningful with a single auth token).
export const SHORT_INACTIVITY_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes
// How long before the (effective) timeout a "Stay signed in?" warning is shown.
export const INACTIVITY_WARNING_MS = 60 * 1000; // 1 minute

const CARWASH_ROUTE_PREFIX = "/carwash";

// The effective timeout is re-derived from whichever page is currently open (the one, single
// active route — this app navigates between "tabs" rather than truly mounting several modules at
// once, so "whichever tab is focused right now" reduces to "whichever route is active now").
export const getEffectiveInactivityTimeoutMs = (pathname = "") =>
  String(pathname).startsWith(CARWASH_ROUTE_PREFIX) ? INACTIVITY_TIMEOUT_MS : SHORT_INACTIVITY_TIMEOUT_MS;

export const getLastActivityAt = () => {
  try {
    const value = Number(localStorage.getItem(SESSION_LAST_ACTIVITY_KEY));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
};

export const markSessionActivity = (timestamp = Date.now()) => {
  try {
    localStorage.setItem(SESSION_LAST_ACTIVITY_KEY, String(timestamp));
  } catch {
    // Ignore storage failures; the in-memory timer will still run for this tab.
  }
};

const API_BASE = String(import.meta.env.VITE_API_URL || "/api").replace(/\/$/, "");

// Tells the server to revoke the token being dropped, so an idle sign-out ends the login for real
// (not just in this browser). Fire-and-forget: keepalive lets it finish while the page redirects.
export const notifyServerLogout = () => {
  let token = null;
  try { token = localStorage.getItem("milik_token"); } catch { /* storage blocked */ }
  if (!token) return;
  fetch(`${API_BASE}/auth/logout`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    credentials: "include",
    keepalive: true,
  }).catch(() => {});
};

// `timeoutMs` defaults to the 60-minute tier for any caller that doesn't pass the current route's
// effective timeout (e.g. a background check with no route context) — never a behavior change for
// those, only for useInactivityLogout's own route-aware calls.
export const hasSessionTimedOut = (timestamp = Date.now(), timeoutMs = INACTIVITY_TIMEOUT_MS) => {
  const lastActivityAt = getLastActivityAt();
  // Signed in but no last-activity time: every sign-in writes one, so it is missing only because an
  // idle session was being cleared (e.g. a phone browser reloading a tab it put to sleep hours ago,
  // where the saved login came back but the time did not). Counting that as fresh restarted the
  // clock and kept the person signed in for good.
  if (!lastActivityAt) return true;
  return timestamp - lastActivityAt >= timeoutMs;
};

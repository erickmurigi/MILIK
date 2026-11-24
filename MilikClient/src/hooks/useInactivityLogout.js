import { useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useLocation } from 'react-router-dom';
import { clearAuth } from '../redux/authSlice';
import { clearClientSessionStorage } from '../utils/sessionCleanup';
import {
  INACTIVITY_WARNING_MS,
  getEffectiveInactivityTimeoutMs,
  hasSessionTimedOut,
  markSessionActivity,
} from '../utils/sessionTimeout';

const API_BASE = String(import.meta.env.VITE_API_URL || "/api").replace(/\/$/, "");

// Prevents mousemove/scroll from running clearTimeout+setTimeout+localStorage at 60 fps.
// At most one reset per 10 s — fine even for the shortest (10-minute) tier.
const ACTIVITY_THROTTLE_MS = 10_000;

// Public display screens (queue displays, kiosk views) must never be logged out —
// they run unattended on TVs with no mouse/keyboard activity.
const isPublicDisplayRoute = (pathname) => pathname.startsWith('/display/');

// Per-module inactivity timeout (see utils/sessionTimeout.js for the policy and why this is a
// single global session whose TIMEOUT DURATION depends on the active route, not several
// independent per-module logouts — there is only one auth token for the whole app). Returns
// { warningVisible, secondsLeft, staySignedIn } so the caller can render a "Stay signed in?"
// warning shortly before the effective timeout fires.
const useInactivityLogout = () => {
  const dispatch = useDispatch();
  const currentUser = useSelector(state => state.auth?.currentUser);
  const location = useLocation();

  const warningTimerRef  = useRef(null);
  const logoutTimerRef   = useRef(null);
  const countdownRef     = useRef(null);
  const logoutStartedRef = useRef(false);
  const lastResetRef     = useRef(0); // timestamp of last successful timer reset
  const pathnameRef      = useRef(location.pathname);
  pathnameRef.current = location.pathname;

  const [warningVisible, setWarningVisible] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  // Event listeners below are attached once (effect deps are just [currentUser, dispatch]) and must
  // never read a stale closure of `warningVisible` — a ref mirrors it so resetInactivityTimer always
  // sees the current value regardless of when the listener closure was created.
  const warningVisibleRef = useRef(false);
  const setWarningVisibleBoth = (value) => {
    warningVisibleRef.current = value;
    setWarningVisible(value);
  };

  const clearAllTimers = () => {
    if (warningTimerRef.current) { clearTimeout(warningTimerRef.current); warningTimerRef.current = null; }
    if (logoutTimerRef.current)  { clearTimeout(logoutTimerRef.current);  logoutTimerRef.current  = null; }
    if (countdownRef.current)    { clearInterval(countdownRef.current);   countdownRef.current    = null; }
  };

  const hideWarning = () => {
    setWarningVisibleBoth(false);
    if (countdownRef.current) { clearInterval(countdownRef.current); countdownRef.current = null; }
  };

  const notifyServerLogout = () => {
    const token = localStorage.getItem('milik_token');
    if (!token) return;
    fetch(`${API_BASE}/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      credentials: 'include',
      keepalive: true,
    }).catch(() => {});
  };

  const forceLogout = () => {
    if (logoutStartedRef.current) return;
    // Never log out a public display screen — it runs unattended on a TV.
    if (isPublicDisplayRoute(pathnameRef.current)) {
      clearAllTimers();
      return;
    }
    logoutStartedRef.current = true;
    clearAllTimers();
    hideWarning();
    const minutes = getEffectiveInactivityTimeoutMs(pathnameRef.current) / 60_000;
    console.warn(`[Session] Inactive for ${minutes} minutes. Logging out.`);
    notifyServerLogout();
    clearClientSessionStorage();
    dispatch(clearAuth());
    // Hard redirect (not a router navigate) so the stale authenticated page is gone from history —
    // the back button must not be able to return to it, and any in-memory app/component state for
    // the page the user was on must not survive into the next login.
    window.location.replace('/login');
  };

  const scheduleInactivityTimer = () => {
    clearAllTimers();
    const effectiveTimeoutMs = getEffectiveInactivityTimeoutMs(pathnameRef.current);
    const warningDelayMs = Math.max(0, effectiveTimeoutMs - INACTIVITY_WARNING_MS);

    warningTimerRef.current = setTimeout(() => {
      setWarningVisibleBoth(true);
      setSecondsLeft(Math.round(INACTIVITY_WARNING_MS / 1000));
      countdownRef.current = setInterval(() => {
        setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
      }, 1000);
    }, warningDelayMs);

    logoutTimerRef.current = setTimeout(forceLogout, effectiveTimeoutMs);
  };

  const resetInactivityTimer = () => {
    const now = Date.now();
    // Throttle: skip if we already reset within the last ACTIVITY_THROTTLE_MS — but never throttle
    // away the FIRST reset after the warning was shown (the user interacting to dismiss it must
    // always take effect immediately).
    if (!warningVisibleRef.current && now - lastResetRef.current < ACTIVITY_THROTTLE_MS) return;
    // Display routes need no timer — clear any leftover and bail
    if (isPublicDisplayRoute(pathnameRef.current)) {
      clearAllTimers();
      hideWarning();
      return;
    }

    const effectiveTimeoutMs = getEffectiveInactivityTimeoutMs(pathnameRef.current);
    if (hasSessionTimedOut(now, effectiveTimeoutMs)) {
      forceLogout();
      return;
    }

    lastResetRef.current = now;
    markSessionActivity(now);
    hideWarning();
    scheduleInactivityTimer();
  };

  // Explicit "Stay signed in" action from the warning modal — same as any other activity, just
  // named for what the user actually clicked. A plain function (like everything else here) is fine:
  // nothing below depends on it being referentially stable across renders.
  const staySignedIn = () => resetInactivityTimer();

  const validateExistingSession = () => {
    // Display routes need no session validation — clear any timer and bail
    if (isPublicDisplayRoute(pathnameRef.current)) {
      clearAllTimers();
      hideWarning();
      return;
    }
    const effectiveTimeoutMs = getEffectiveInactivityTimeoutMs(pathnameRef.current);
    if (hasSessionTimedOut(undefined, effectiveTimeoutMs)) {
      forceLogout();
      return;
    }
    scheduleInactivityTimer();
  };

  // Switching module/route re-derives the effective timeout immediately — moving into a
  // short-timeout module tightens the clock right away; moving into a longer one relaxes it —
  // matching "whichever page you're on now" rather than carrying over whatever the previous
  // page's timer had already counted down.
  useEffect(() => {
    if (!currentUser) return;
    validateExistingSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, currentUser]);

  useEffect(() => {
    if (!currentUser) {
      clearAllTimers();
      hideWarning();
      logoutStartedRef.current = false;
      lastResetRef.current = 0; // clear throttle so the next login fires immediately
      return undefined;
    }

    const activityEvents = ['mousedown', 'keydown', 'scroll', 'touchstart', 'click', 'mousemove'];

    activityEvents.forEach(event => {
      document.addEventListener(event, resetInactivityTimer, true);
    });
    window.addEventListener('focus', validateExistingSession);
    window.addEventListener('pageshow', validateExistingSession);
    document.addEventListener('visibilitychange', validateExistingSession);

    validateExistingSession();

    return () => {
      activityEvents.forEach(event => {
        document.removeEventListener(event, resetInactivityTimer, true);
      });
      window.removeEventListener('focus', validateExistingSession);
      window.removeEventListener('pageshow', validateExistingSession);
      document.removeEventListener('visibilitychange', validateExistingSession);
      clearAllTimers();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser, dispatch]);

  return { warningVisible, secondsLeft, staySignedIn };
};

export default useInactivityLogout;

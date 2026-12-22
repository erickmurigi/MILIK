import { useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useLocation } from 'react-router-dom';
import { clearAuth } from '../redux/authSlice';
import { clearClientSessionStorage } from '../utils/sessionCleanup';
import {
  INACTIVITY_WARNING_MS,
  getEffectiveInactivityTimeoutMs,
  hasSessionTimedOut,
  getLastActivityAt,
  SIGNOUT_BROADCAST_KEY,
  SESSION_LAST_ACTIVITY_KEY,
  markSessionActivity,
  notifyServerLogout,
} from '../utils/sessionTimeout';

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
    const lastActivityAt = getLastActivityAt(); // read before the clear below
    const notice = JSON.stringify({ minutes, at: Date.now(), lastActivityAt });
    // Other open tabs are signed out by App.jsx's storage listener when the token disappears; this
    // tells them why (sessionStorage is per-tab). Written before the clear so it is there first.
    try { localStorage.setItem(SIGNOUT_BROADCAST_KEY, notice); } catch { /* ignore */ }
    notifyServerLogout();
    clearClientSessionStorage();
    // tells the login page why the person is there (read once, then removed) — set after the clear above
    try {
      sessionStorage.setItem('milik_signout_notice', notice);
    } catch {
      // storage blocked: the login page simply shows no notice
    }
    dispatch(clearAuth());
    // Hard redirect (not a router navigate) so the stale authenticated page is gone from history —
    // the back button must not be able to return to it, and any in-memory app/component state for
    // the page the user was on must not survive into the next login.
    window.location.replace('/login');
  };

  // Timers count from the last activity in ANY tab (milik_last_activity_at is shared), and check it
  // again when they fire: a background tab must not sign you out while you're working in another.
  const scheduleInactivityTimer = () => {
    clearAllTimers();
    const effectiveTimeoutMs = getEffectiveInactivityTimeoutMs(pathnameRef.current);
    const lastActivityAt = getLastActivityAt() || Date.now();
    const remainingMs = Math.max(0, lastActivityAt + effectiveTimeoutMs - Date.now());
    const warningDelayMs = Math.max(0, remainingMs - INACTIVITY_WARNING_MS);
    const activeElsewhere = () => (getLastActivityAt() || 0) > lastActivityAt;

    warningTimerRef.current = setTimeout(() => {
      if (activeElsewhere()) { scheduleInactivityTimer(); return; }
      // Counted from the real deadline, not ticked down: background tabs slow timers to once a
      // minute, and a warning raised with under a minute left must not start at 60s.
      const deadline = lastActivityAt + effectiveTimeoutMs;
      const tick = () => setSecondsLeft(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
      tick();
      setWarningVisibleBoth(true);
      countdownRef.current = setInterval(tick, 1000);
    }, warningDelayMs);

    logoutTimerRef.current = setTimeout(() => {
      if (activeElsewhere()) { hideWarning(); scheduleInactivityTimer(); return; }
      forceLogout();
    }, remainingMs);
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

    // Activity in another tab: drop this tab's "Still there?" box straight away and restart its clock
    // from that activity (otherwise the box lingers until this tab's own timer fires).
    const handleSharedActivity = (event) => {
      if (event.key !== SESSION_LAST_ACTIVITY_KEY || logoutStartedRef.current) return;
      hideWarning();
      scheduleInactivityTimer();
    };

    activityEvents.forEach(event => {
      document.addEventListener(event, resetInactivityTimer, true);
    });
    window.addEventListener('storage', handleSharedActivity);
    window.addEventListener('focus', validateExistingSession);
    window.addEventListener('pageshow', validateExistingSession);
    document.addEventListener('visibilitychange', validateExistingSession);

    validateExistingSession();

    return () => {
      activityEvents.forEach(event => {
        document.removeEventListener(event, resetInactivityTimer, true);
      });
      window.removeEventListener('storage', handleSharedActivity);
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

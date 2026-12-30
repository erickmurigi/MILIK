import { useEffect, useSyncExternalStore } from 'react';
import { io } from 'socket.io-client';
import { onSessionCleanup } from './sessionCleanup';

const resolveSocketUrl = () => {
  const configuredApiUrl = String(import.meta.env.VITE_API_URL || '/api').trim();
  const normalizedApiUrl = configuredApiUrl.endsWith('/') ? configuredApiUrl.slice(0, -1) : configuredApiUrl;

  if (normalizedApiUrl === '/api') {
    return window.location.origin;
  }

  return normalizedApiUrl.endsWith('/api')
    ? normalizedApiUrl.slice(0, -4)
    : normalizedApiUrl;
};

let socketInstance = null;

// The socket is a module-level singleton living outside React, shared by every component
// that calls useSocket() — useSyncExternalStore is React's own API for exactly this shape
// (subscribe to an external store, read a consistent snapshot). It replaces an earlier
// ref-read-during-render (the value never updated a mounted component once the socket
// connected) and, after that, a setState-inside-an-effect (flagged for the same reason
// ModuleTabManager's tab state is — see the note there); useSyncExternalStore's own
// re-render mechanism isn't a local setState call, so neither pitfall applies here.
const listeners = new Set();
const notifyListeners = () => { listeners.forEach((cb) => cb()); };
const subscribe = (callback) => {
  listeners.add(callback);
  return () => listeners.delete(callback);
};
const getSnapshot = () => socketInstance;

const ensureSocketConnected = () => {
  if (socketInstance) return;

  const socketUrl = resolveSocketUrl();

  socketInstance = io(socketUrl, {
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 30000,
    reconnectionAttempts: Infinity, // live refresh stays on through a dropped connection
    // A callback, not a static object: socket.io-client re-invokes this on every (re)connection
    // attempt, so a reconnect always carries whatever token is CURRENTLY in localStorage. The old
    // static `{ token }` snapshot was read once at construction time and then reused unchanged on
    // every subsequent reconnection attempt for the lifetime of this socket instance — if the token
    // was ever rotated/refreshed after the socket connected, every later reconnect kept sending the
    // original, now-stale token and would be rejected by the server's auth middleware forever.
    auth: (cb) => cb({ token: localStorage.getItem('milik_token') || undefined }),
  });

  socketInstance.on('connect', () => {
    console.log('Socket connected:', socketInstance.id);
  });

  socketInstance.on('disconnect', () => {
    console.log('Socket disconnected');
  });

  socketInstance.on('error', (error) => {
    console.error('Socket error:', error);
  });

  notifyListeners();
};

export const disconnectSocket = () => {
  if (!socketInstance) return;

  try {
    socketInstance.removeAllListeners();
    socketInstance.disconnect();
  } catch (error) {
    console.warn("Failed to disconnect socket cleanly", error);
  } finally {
    socketInstance = null;
    notifyListeners();
  }
};

// signing out closes the socket (sessionCleanup doesn't import this file, see the note there)
onSessionCleanup(disconnectSocket);

const useSocket = () => {
  useEffect(() => {
    ensureSocketConnected();

    // Cleanup on unmount - disconnect if this is the last component
    return () => {
      // Only disconnect if we're truly unmounting the app
      // Individual components should keep the socket alive
    };
  }, []);

  return useSyncExternalStore(subscribe, getSnapshot);
};

export default useSocket;

import { forgetAllTabs } from "./workspaceTabsStore";
import { clearAllDirty } from "./unsavedChanges";

const SESSION_KEYS = [
  "milik_token",
  "milik_user",
  "token",
  "dXNlcg==",
  "app-tabs",
  "active-tab",
  "milik-open-modules",
  "milik-active-module",
  "milik_last_activity_at",
  "persist:root",
  // a support "view as" session set aside — signing out ends it too (logout revokes both tokens)
  "milik_view_as_return",
  "milik_view_as",
  "recentModules", // the module dashboard's order of recently opened modules
];

// Modules that hold session state register a cleanup here instead of being imported by this file,
// so the startup code (and every website visitor) doesn't download them. socketService registers its
// disconnect when it is first loaded; if it never loaded, there is no socket to close.
const cleanupHooks = new Set();
export const onSessionCleanup = (fn) => { cleanupHooks.add(fn); };

export const clearClientSessionStorage = () => {
  cleanupHooks.forEach((fn) => {
    try { fn(); } catch (error) { console.warn("Session cleanup hook failed", error); }
  });
  // every company's open tabs and remembered page state (in memory and saved)
  forgetAllTabs();
  clearAllDirty();

  try {
    SESSION_KEYS.forEach((key) => {
      try {
        localStorage.removeItem(key);
      } catch (error) {
        console.warn(`Failed to remove storage key: ${key}`, error);
      }
    });
  } catch (error) {
    console.warn("Failed to clear localStorage session keys", error);
  }

  // the company switcher's "recent companies" and the menu's recent pages (per user)
  try {
    Object.keys(localStorage)
      .filter((key) => key.startsWith("milik-recent-companies:") || key.startsWith("milik-recent-pages:"))
      .forEach((key) => localStorage.removeItem(key));
  } catch { /* storage blocked */ }

  try {
    sessionStorage.clear();
  } catch (error) {
    console.warn("Failed to clear sessionStorage", error);
  }
};

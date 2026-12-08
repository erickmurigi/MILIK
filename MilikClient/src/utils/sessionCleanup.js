import { disconnectSocket } from "./socketService";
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

export const clearClientSessionStorage = () => {
  disconnectSocket();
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

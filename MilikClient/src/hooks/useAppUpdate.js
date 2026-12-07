// Keeps an open tab on the latest deployed Milik. A single-page app keeps running the code it first
// loaded, so a tab left open across a deploy (even through sign-out and sign-in) would show the old
// screens until a manual refresh. This checks version.json (written by each build, see vite.config.js)
// when the tab comes back into view and every few minutes; once a newer build is out, the next page
// change loads it — never mid-edit, and the signed-in session is saved first so nothing is lost.
// A page chunk that no longer exists after a deploy (vite:preloadError) also reloads, once.
import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { persistor } from "../redux/store";
import { dirtyPaths } from "../utils/unsavedChanges";

const CURRENT = import.meta.env.VITE_APP_BUILD;
const CHECK_EVERY_MS = 5 * 60 * 1000;
const MIN_GAP_MS = 60 * 1000;
const CHUNK_RELOAD_KEY = "milik_chunk_reload_at";

let newerBuild = false;
let lastCheck = 0;

const checkForUpdate = async () => {
  if (newerBuild || Date.now() - lastCheck < MIN_GAP_MS) return;
  lastCheck = Date.now();
  try {
    const res = await fetch(`/version.json?t=${lastCheck}`, { cache: "no-store" });
    if (!res.ok) return;
    const { build } = await res.json();
    if (build && build !== CURRENT) newerBuild = true;
  } catch { /* offline: try again later */ }
};

const reloadSafely = async () => {
  try { await persistor.flush(); } catch { /* reload anyway */ }
  window.location.reload();
};

export default function useAppUpdate() {
  const location = useLocation();

  useEffect(() => {
    if (!import.meta.env.PROD || !CURRENT) return undefined;
    const onVisible = () => { if (document.visibilityState === "visible") checkForUpdate(); };
    const timer = setInterval(onVisible, CHECK_EVERY_MS);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);

    // a page's code file was replaced by a deploy: load the new app (at most once a minute, no loops)
    const onChunkError = (event) => {
      let last = 0;
      try { last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY)) || 0; } catch { /* blocked */ }
      if (Date.now() - last < MIN_GAP_MS) return;
      event.preventDefault();
      try { sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now())); } catch { /* blocked */ }
      reloadSafely();
    };
    window.addEventListener("vite:preloadError", onChunkError);

    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener("vite:preloadError", onChunkError);
    };
  }, []);

  // A page change is the moment to move to the newer build: the user is between pages anyway.
  useEffect(() => {
    if (newerBuild && !dirtyPaths().length) reloadSafely();
  }, [location.key]);
}

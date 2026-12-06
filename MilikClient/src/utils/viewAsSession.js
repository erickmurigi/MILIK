// Support "view as user": a Milik admin temporarily sees Milik as one user (read-only, 30 minutes).
// The admin's own session is set aside in localStorage and put back when the view ends — by the End
// button, when the 30 minutes run out, or when the server rejects the view-as token.
import { adminRequests } from "./requestMethods";

const RETURN_KEY = "milik_view_as_return";
const INFO_KEY = "milik_view_as";

const readJson = (key) => {
  try { return JSON.parse(localStorage.getItem(key) || "null"); } catch { return null; }
};

const tokenClaims = (token) => {
  try {
    const part = String(token || "").split(".")[1];
    return JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return null;
  }
};

/** The running view-as session ({ name, email, by, expiresAt }), or null. */
export const getViewAsInfo = () => {
  const info = readJson(INFO_KEY);
  if (!info) return null;
  // only while the active token really is a view-as token
  return tokenClaims(localStorage.getItem("milik_token"))?.viewAs ? info : null;
};

export const isViewAsActive = () => Boolean(readJson(RETURN_KEY));

/**
 * Starts viewing as a user: asks the server (an authenticator code may be requested first), sets the
 * admin's session aside, signs the browser in as that user and reloads into their workspace.
 * `signIn(data)` stores a signed-in response in redux (completeLogin).
 */
export const startViewAsSession = async ({ userId, reason = "", returnPath, signIn, flush }) => {
  const res = await adminRequests.post("/view-as/start", { userId, reason: String(reason).trim().slice(0, 300) });
  localStorage.setItem(RETURN_KEY, JSON.stringify({
    token: localStorage.getItem("milik_token"),
    user: localStorage.getItem("milik_user"),
    companyId: localStorage.getItem("milik_active_company_id"),
    path: returnPath || "/system-setup/users",
  }));
  localStorage.setItem(INFO_KEY, JSON.stringify(res.data.viewAs));
  await signIn(res.data);
  if (flush) await flush();
  window.location.assign("/moduleDashboard");
};

/**
 * Puts the admin's own session back and reloads. Plain storage writes (no redux) so the request
 * interceptor can call it too; the persisted redux copy is dropped so the app boots from the
 * restored token instead of rehydrating the view-as user.
 */
export const restoreAdminSession = (notice = "") => {
  const saved = readJson(RETURN_KEY);
  try {
    localStorage.removeItem(INFO_KEY);
    localStorage.removeItem(RETURN_KEY);
    localStorage.removeItem("persist:root");
    if (saved?.token) {
      localStorage.setItem("milik_token", saved.token);
      if (saved.user) localStorage.setItem("milik_user", saved.user);
      if (saved.companyId) localStorage.setItem("milik_active_company_id", saved.companyId);
      else localStorage.removeItem("milik_active_company_id");
    }
    if (notice) sessionStorage.setItem("milik_view_as_notice", notice);
  } catch {
    // storage blocked: the reload below still lands on login
  }
  window.location.assign(saved?.token ? saved.path || "/system-setup/users" : "/login");
};

export const endViewAsSession = async (notice = "") => {
  try {
    await adminRequests.post("/view-as/end");
  } catch {
    // already expired or revoked — restoring is all that matters
  }
  restoreAdminSession(notice);
};

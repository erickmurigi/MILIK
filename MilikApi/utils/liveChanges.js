// Live refresh: after any successful save (POST/PUT/PATCH/DELETE under /api) the company's other open
// screens are told "something changed in <area>", and refetch what they show. One small message per
// company per second at most (bursts like a bulk import collapse into one); the payload carries no
// data, only the area and who did it, so a client never receives records it couldn't load itself.
import { emitToCompany } from "./socketManager.js";

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
// requests that change nothing anyone else is looking at (or have their own live events)
const SKIP = /^\/api\/(auth|push|notifications|preview|pdf|print|socket|track|trial|demo|public|site|health)\b|\/(preview|pdf|print|export|search|lookup|validate|calculate|quote-preview)\b/i;
const WINDOW_MS = 1000;

const pending = new Map(); // company -> { areas:Set, by:Set, timer }

const flush = (company) => {
  const p = pending.get(company);
  pending.delete(company);
  if (!p) return;
  emitToCompany(company, "data:changed", { company, areas: [...p.areas], by: [...p.by], at: Date.now() });
};

/** Queue a change notice for a company (also used by writes that don't come through HTTP, e.g. bank payments). */
export const noteCompanyChange = (company, area = "", by = "") => {
  if (!company) return;
  const key = String(company);
  let p = pending.get(key);
  if (!p) {
    p = { areas: new Set(), by: new Set(), timer: null };
    pending.set(key, p);
    p.timer = setTimeout(() => flush(key), WINDOW_MS);
    p.timer.unref?.();
  }
  if (area) p.areas.add(area);
  p.by.add(by ? String(by) : "system");
};

// "/api/inventory/products/123" -> "inventory/products"; "/api/tenants/abc/notes" -> "tenants"
const areaOf = (path) => {
  const parts = String(path || "").replace(/^\/api\//, "").split("/").filter(Boolean);
  const words = [];
  for (const p of parts) {
    if (/^[0-9a-f]{24}$/i.test(p) || /^\d+$/.test(p)) break;
    words.push(p);
    if (words.length === 2) break;
  }
  return words.join("/");
};

export const liveChangesMiddleware = (req, res, next) => {
  if (!MUTATING.has(req.method)) return next();
  const path = req.originalUrl.split("?")[0];
  if (!path.startsWith("/api/") || SKIP.test(path)) return next();
  res.on("finish", () => {
    if (res.statusCode >= 400) return;
    const company = req.headers["x-active-company-id"] || req.headers["x-company-id"] || req.user?.company?._id || req.user?.company;
    const by = req.user?.id || req.user?._id;
    if (!company || !by) return; // unauthenticated callbacks (banks, M-Pesa) call noteCompanyChange themselves
    noteCompanyChange(String(company), areaOf(path), String(by));
  });
  next();
};

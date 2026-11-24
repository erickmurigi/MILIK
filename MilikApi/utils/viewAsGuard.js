// A support "view as user" session is read-only, everywhere. Mounted once, before every route, so
// no endpoint can be missed: any request that would change something is refused while the token
// carries the viewAs claim. Only ending the session (and sign-out / token refresh) gets through.
//
// The token is only decoded here, not verified — verifyToken still verifies it on the route. A forged
// viewAs claim could only ever block its own sender.
import jwt from "jsonwebtoken";
import { extractAuthCookieToken } from "./authCookie.js";

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const ALLOWED_WRITES = new Set(["/api/view-as/end", "/api/auth/logout", "/api/auth/refresh"]);

const tokenOf = (req) => {
  const header = req.headers?.authorization;
  if (header && header.startsWith("Bearer ")) return header.slice(7);
  return extractAuthCookieToken(req.cookies);
};

export const blockViewAsWrites = (req, res, next) => {
  if (READ_METHODS.has(req.method)) return next();
  const token = tokenOf(req);
  if (!token) return next();
  let claims = null;
  try {
    claims = jwt.decode(token);
  } catch {
    return next();
  }
  if (!claims?.viewAs) return next();
  const path = String(req.originalUrl || req.url || "").split("?")[0].replace(/\/+$/, "");
  if (ALLOWED_WRITES.has(path)) return next();
  return res.status(403).json({
    success: false,
    code: "VIEW_AS_READ_ONLY",
    message: "You're viewing Milik as this user, so changes are turned off. End the view-as session to make changes.",
  });
};

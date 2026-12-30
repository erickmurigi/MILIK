// Reads the till screen needs (branches, tills, payment methods, POS settings, categories) are guarded by
// back-office rights (inv-locations.view, inv-tills.view…). A cashier who may use the till (pos-terminal.view)
// must still be able to load them, or the till shows "no shop location yet". Read-only lists only.
import { requireCompanyPermission } from "../../../controllers/verifyToken.js";

const canPos = requireCompanyPermission("pos-terminal", "view", "inventory");

/** The back-office right, or the till right. */
export const orTill = (check) => (req, res, next) => check(req, res, (err) => (err ? canPos(req, res, next) : next()));

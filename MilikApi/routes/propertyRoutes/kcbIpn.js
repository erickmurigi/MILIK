import express from "express";
import { handleKcbIpn } from "../../controllers/propertyController/kcbCollections.js";
import { kcbIPWhitelist } from "../../utils/ipWhiteList.js";

const router = express.Router();

// KCB Buni calls this endpoint — IP-whitelisted (configure KCB_IPS in production). See the
// security note in kcbCollections.js: KCB's Signature header isn't verified yet (undocumented
// by KCB), so this IP allowlist is the real defense until that's resolved with KCB directly.
router.post("/", kcbIPWhitelist, handleKcbIpn);

export default router;

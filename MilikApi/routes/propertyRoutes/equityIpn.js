import express from "express";
import { handleEquityIpn } from "../../controllers/propertyController/equityPaymentLinks.js";

const router = express.Router();

// Equity/Jenga calls this per-config IPN URL once a Payment Link is paid or fails. Protected by
// HTTP Basic Auth using the ipnUsername/ipnPassword WE chose and registered with Jenga HQ for
// this config (Settings > IPN > New IPN) — verified inside the controller once :configId
// resolves which company/config's credentials to check the Authorization header against.
router.post("/:configId", handleEquityIpn);

export default router;

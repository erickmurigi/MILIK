// Liabilities the system posts to on its own (mirrors MODULE_CONTROLLED_LIABILITY_CODES in
// MilikApi/services/chartOfAccountsService.js, which is what actually enforces it). Kept out of every
// "payable account" picker so a supplier bill can't land on agents' commissions, owner clearing, etc.
const SYSTEM_LIABILITY_CODES = new Set([
  "2100", "2110", "2130", "2141", "2150", "2199",
  "2160", "2161",
  "2170", "2171", "2172", "2173", "2174", "2175",
  "2180", "2181", "2185", "2186", "2151", "2163", "2166",
  "2190", "2165", "2136",
]);

export const isSelectablePayable = (account) =>
  !(account?.isSystem && SYSTEM_LIABILITY_CODES.has(String(account.code || "").trim()));

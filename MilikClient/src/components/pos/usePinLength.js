// The company's till PIN length (POS settings → Till security), 4 by default. Shares the one POS settings
// query (usePosSettings) with the till and the product form, so saving the settings updates every PIN pad at once.
import { usePosSettings } from "../../pages/Inventory/invStockPickers";

export const usePinLength = () => (Number(usePosSettings()?.pinLength) === 6 ? 6 : 4);

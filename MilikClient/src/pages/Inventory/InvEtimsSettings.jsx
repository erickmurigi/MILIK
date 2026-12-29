import React from "react";
import InventoryShell from "./InventoryShell";
import { EtimsSettingsForm } from "../Clients/ClientEtimsSettings";
import { inventoryApi } from "../../services/inventoryApi";

// The company's KRA eTIMS device, from Inventory: same record as Contract Management → KRA eTIMS.
// Saving is checked on the server (till settings rights), so the form always offers Save.
const InvEtimsSettings = () => (
  <InventoryShell>
    <div className="shrink-0 border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
      <b className="text-slate-800">KRA eTIMS</b> · the company's KRA device details. Saved once for the whole company:
      Contract Management invoices and till sales both use them. Till sales are sent only when
      "Send till sales to KRA eTIMS" is on in Receipt Settings.
    </div>
    <EtimsSettingsForm api={inventoryApi.etimsSettings} canEdit />
  </InventoryShell>
);

export default InvEtimsSettings;

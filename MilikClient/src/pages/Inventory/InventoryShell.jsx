import React from "react";
import DashboardLayout from "../../components/Layout/DashboardLayout";

// Page frame for every Inventory & POS screen: no title strip (the navbar + tab strip carry
// identity), the page's own toolbar is the first thing under the tabs, content fills the height.
const InventoryShell = ({ children, scroll = false }) => (
  <DashboardLayout lockContentScroll={!scroll}>
    <div className={scroll ? "min-h-full bg-[#F4F7F5] p-1.5 text-slate-900" : "flex h-full min-h-0 flex-col bg-[#F4F7F5] p-1.5 text-slate-900"}>
      {scroll ? children : <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>}
    </div>
  </DashboardLayout>
);

export default InventoryShell;

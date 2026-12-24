// The side-panel tab to show: the remembered one if this record has it, else the first.
// (Kept out of SaleDealPanelShared.jsx so that file exports components only — fast refresh.)
export const pickPanelTab = (tabs, wanted) => (tabs.some((t) => t.key === wanted) ? wanted : tabs[0]?.key);

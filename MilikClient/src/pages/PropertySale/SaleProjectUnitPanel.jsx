import React from "react";
import { Link } from "react-router-dom";
import { FaEdit, FaExternalLinkAlt, FaUnlink } from "react-icons/fa";
import { fmtKES } from "../../services/propertySaleApi";
import StatusBadge from "../../components/common/StatusBadge";
import { LISTING_STATUS_MAP } from "../../utils/saleListingConstants";
import { listingAgentText } from "../../utils/saleAgent";
import { PanelButton, PanelFacts, PanelFooter, PanelStats, SalePanel } from "./SaleDealPanelShared";

// Side panel with one unit's details and actions (shared SalePanel layout; one view, so no tabs).
const SaleProjectUnitPanel = React.memo(function SaleProjectUnitPanel({ unit, terms, busy, onClose, onEdit, onDetach }) {
  const rows = [
    [`${terms.saleListing} No.`, unit.listingNumber],
    ["Title", unit.title],
    ["Block", unit.block],
    ["Type", String(unit.propertyType || "").replace(/_/g, " ")],
    ["Size", unit.size ? `${unit.size} ${unit.sizeUnit || ""}`.trim() : null],
    [terms.saleAgent, listingAgentText(unit, terms.saleProject.toLowerCase())],
    ["Title deed", unit.titleDeedAvailable ? "Available" : "Not available"],
  ];

  return (
    <SalePanel
      code={unit.unitNumber || unit.listingNumber}
      badges={<StatusBadge status={unit.status} map={LISTING_STATUS_MAP} />}
      title={unit.title}
      onClose={onClose}
      summary={<PanelStats items={[{ label: "Price", value: fmtKES(unit.askingPrice) }]} />}
      footer={
        <PanelFooter
          left={<PanelButton tone="brand" icon={FaEdit} label={`Edit ${terms.saleUnit}`} onClick={() => onEdit(unit)} />}
          right={<PanelButton tone="danger" icon={FaUnlink} label="Remove" disabled={busy} onClick={() => onDetach(unit)} />}
        />
      }
    >
      <PanelFacts rows={rows} capitalize />
      <div className="px-4 py-2">
        <Link to="/sale/offers" className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0B3B2E] hover:underline">
          <FaExternalLinkAlt size={9} /> View {terms.saleOffers.toLowerCase()}
        </Link>
      </div>
    </SalePanel>
  );
});

export default SaleProjectUnitPanel;

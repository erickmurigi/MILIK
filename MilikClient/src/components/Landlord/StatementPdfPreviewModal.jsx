// The landlord statement in the shared Milik PDF viewer. Used by the live Landlord Statement page
// and by Landlord Statement History (processed statements open their source statement here).
import React, { useMemo } from "react";
import PdfPreviewModal from "../common/PdfPreviewModal";

const fmtDay = (d) => new Date(d).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" });

const StatementPdfPreviewModal = React.memo(function StatementPdfPreviewModal({
  open, statementId, propertyLabel, periodStart, periodEnd, onClose, isSelfManaged = false,
}) {
  const periodLabel = useMemo(() => (periodStart && periodEnd ? `${fmtDay(periodStart)} – ${fmtDay(periodEnd)}` : ""), [periodStart, periodEnd]);
  const period = (periodStart || "").slice(0, 7);
  return (
    <PdfPreviewModal
      open={open}
      path={statementId ? `/statements/${statementId}/pdf` : ""}
      title={isSelfManaged ? "Property Performance Statement" : "Landlord Statement"}
      subtitle={[propertyLabel, periodLabel].filter(Boolean).join(" · ")}
      // the server names it "{Property} - Landlord Statement - {period} - {no}.pdf", like the Excel
      fallbackFilename={`Statement-${(propertyLabel || "Property").replace(/\s+/g, "_")}-${period}.pdf`}
      errorMessage="Failed to load statement PDF"
      onClose={onClose}
    />
  );
});

export default StatementPdfPreviewModal;

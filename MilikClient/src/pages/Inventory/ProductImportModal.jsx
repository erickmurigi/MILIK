import React from "react";
import ImportModal from "../../components/Modals/ImportModal";
import { parseProductsExcel, downloadProductsTemplate } from "../../utils/excelTemplates";
import { inventoryApi } from "../../services/inventoryApi";
import { fmtAmt } from "./invHelpers";

const PREVIEW_COLS = [
  { header: "Name", render: (r) => <span className="font-semibold">{r.name}</span> },
  { header: "SKU", render: (r) => r.sku || "-" },
  { header: "Category", render: (r) => r.category || "-" },
  { header: "Selling price", render: (r) => <span className="tabular-nums">{fmtAmt(r.sellingPrice)}</span> },
  { header: "Cost", render: (r) => <span className="tabular-nums">{fmtAmt(r.costPrice)}</span> },
  { header: "VAT", render: (r) => `${r.vatRate}%` },
  { header: "Track stock", render: (r) => (r.trackStock ? "Yes" : "No") },
  { header: "Serial", render: (r) => (r.serialized ? "Yes" : "") },
];

/** The one product import, used by the Products page and the till. onImported runs after any rows are saved. */
const ProductImportModal = ({ isOpen, onClose, onImported }) => {
  const handleImport = async (importRows) => {
    const result = await inventoryApi.bulkImportProducts(importRows);
    await onImported?.();
    const errors = Array.isArray(result?.errors) ? result.errors : [];
    return {
      successful: Array.from({ length: result?.created ?? 0 }),
      failed: errors.map((e) => ({ row: e.row, name: e.name, error: e.reason })),
    };
  };

  return (
    <ImportModal
      isOpen={isOpen}
      onClose={onClose}
      title="Import products from Excel / CSV"
      entityName="product"
      parseFile={parseProductsExcel}
      downloadTemplate={downloadProductsTemplate}
      onImport={handleImport}
      accept=".xlsx,.xls,.csv"
      maxWidthClass="max-w-4xl"
      zIndexClass="z-[130]"
      getErrorRowLabel={(e) => e.name}
      getFailureRowLabel={(f) => f.name}
      previewCols={PREVIEW_COLS}
    />
  );
};

export default ProductImportModal;

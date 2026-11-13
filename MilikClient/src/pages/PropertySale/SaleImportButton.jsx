import React, { useCallback, useState } from "react";
import { FaFileImport } from "react-icons/fa";
import ImportModal from "../../components/Modals/ImportModal";
import ListToolbar from "../../components/common/ListToolbar";

// Toolbar "Import" button + the shared import modal for the Property Sales record types driven by
// utils/saleImportTemplates.js (owners, agents, projects, leads). The xlsx helpers are only loaded when
// the user actually downloads a template or picks a file, and the modal only mounts while open.
const loadTemplates = () => import("../../utils/saleImportTemplates");

const SaleImportButton = ({ kind, title, entityName, importFn, onImported, previewCols, labelField = "fullName" }) => {
  const [open, setOpen] = useState(false);

  const parseFile = useCallback((file) => loadTemplates().then((m) => m.parseSaleImportFile(kind, file)), [kind]);
  const downloadTemplate = useCallback(() => loadTemplates().then((m) => m.downloadSaleImportTemplate(kind)), [kind]);
  const onImport = useCallback(async (rows) => {
    const res = await importFn(rows);
    await onImported?.();
    return res;
  }, [importFn, onImported]);
  const rowLabel = useCallback((item) => item?.[labelField] || "", [labelField]);

  return (
    <>
      <ListToolbar.Button icon={FaFileImport} variant="outline" onClick={() => setOpen(true)}>
        Import
      </ListToolbar.Button>
      {open && (
        <ImportModal
          isOpen
          onClose={() => setOpen(false)}
          title={title}
          entityName={entityName}
          parseFile={parseFile}
          downloadTemplate={downloadTemplate}
          onImport={onImport}
          previewCols={previewCols}
          getErrorRowLabel={rowLabel}
          getFailureRowLabel={rowLabel}
        />
      )}
    </>
  );
};

export default SaleImportButton;

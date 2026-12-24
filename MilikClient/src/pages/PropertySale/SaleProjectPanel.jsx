import React, { useState } from "react";
import { FaEdit, FaExternalLinkAlt } from "react-icons/fa";
import { toast } from "react-toastify";
import StatusBadge from "../../components/common/StatusBadge";
import { saleApi, fmtKES } from "../../services/propertySaleApi";
import { useTerms } from "../../hooks/useTerm";
import SalePhotoGallery from "./SalePhotoGallery";
import SaleProjectProgressBar from "./SaleProjectProgressBar";
import { PROJECT_STATUS_MAP, errorMessage, fmtPct } from "./SaleProjectShared";
import { PanelButton, PanelFacts, PanelFooter, PanelNote, PanelStats, SalePanel } from "./SaleDealPanelShared";
import { pickPanelTab } from "./salePanelTabs";

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("en-KE", { day: "2-digit", month: "short", year: "numeric" }) : null);

// Right-hand detail panel of the Projects list: summary, details, photos, quick actions.
export default function SaleProjectPanel({ project, onClose, onOpen, onEdit, onChanged }) {
  const T = useTerms("saleProject", "saleUnits", "saleAgent", "saleAdvocate");
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState("details");
  const u = project.units || {};

  const upload = async (files) => {
    setBusy(true);
    try {
      const fd = new FormData();
      files.forEach((f) => fd.append("images", f));
      await saleApi.uploadProjectImages(project._id, fd);
      await onChanged?.();
      toast.success(`${files.length} photo${files.length > 1 ? "s" : ""} uploaded`);
    } catch (err) {
      toast.error(errorMessage(err, "Upload failed"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (url) => {
    setBusy(true);
    try {
      await saleApi.deleteProjectImage(project._id, url);
      await onChanged?.();
      toast.success("Photo removed");
    } catch (err) {
      toast.error(errorMessage(err, "Failed to remove photo"));
    } finally {
      setBusy(false);
    }
  };

  const rows = [
    ["Location", [project.town, project.county].filter(Boolean).join(", ") || project.location],
    [T.saleAgent, project.assignedAgent?.fullName],
    [T.saleAdvocate, project.assignedAdvocate?.fullName],
    ["Available", `${u.available || 0} of ${u.total || 0}`],
    ["Sell-through", fmtPct(project.sellThrough)],
    ["Launched", fmtDate(project.launchDate)],
    ["Target", project.targetUnits ? `${project.targetUnits} ${T.saleUnits.toLowerCase()}` : null],
  ];
  const images = project.images || [];
  const tabs = [
    { key: "details", label: "Details" },
    { key: "photos", label: "Photos", count: images.length },
  ];
  const active = pickPanelTab(tabs, tab);

  // Shared SalePanel layout (same as Deals/Listings): figures pinned, Details / Photos tabs.
  return (
    <SalePanel
      code={project.projectNumber}
      badges={<StatusBadge status={project.status} map={PROJECT_STATUS_MAP} />}
      title={project.name}
      onClose={onClose}
      summary={
        <PanelStats items={[
          { label: T.saleUnits, value: String(u.total || 0) },
          { label: "Sold", value: String(u.sold || 0), cls: "text-emerald-700" },
          { label: "Value", value: fmtKES(project.value?.total || 0) },
        ]}>
          <div className="border-t border-slate-200 px-4 py-2"><SaleProjectProgressBar units={u} /></div>
        </PanelStats>
      }
      tabs={tabs}
      activeTab={active}
      onTabChange={setTab}
      footer={
        <PanelFooter
          left={<PanelButton tone="brand" icon={FaExternalLinkAlt} label={`Open ${T.saleProject}`} onClick={() => onOpen(project)} />}
          right={<PanelButton icon={FaEdit} label="Edit" onClick={() => onEdit(project)} />}
        />
      }
    >
      {active === "details" && <>
        <PanelFacts rows={rows} />
        {project.description && <PanelNote label="Description">{project.description}</PanelNote>}
      </>}
      {active === "photos" && (
        <SalePhotoGallery
          images={images}
          busy={busy}
          onUpload={upload}
          onDelete={remove}
          emptyHint={`Upload photos to showcase this ${T.saleProject.toLowerCase()} to buyers`}
        />
      )}
    </SalePanel>
  );
}

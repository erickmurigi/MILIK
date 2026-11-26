// The Milik statement viewer: the server-rendered statement PDF in a full-screen preview with
// Print, Save PDF and close (Esc). Used by the live Landlord Statement page and by Landlord
// Statement History (processed statements open their source statement here).
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FaDownload, FaPrint, FaTimes } from "react-icons/fa";
import { toast } from "react-toastify";
import { fetchDocumentBlob, filenameFrom } from "../../utils/downloadStatementExcel";

const PDF_MODAL_KEYFRAMES = `
  @keyframes mlkPdfIn  { from { opacity:0; transform:scale(0.97) } to { opacity:1; transform:scale(1) } }
  @keyframes mlkPdfOut { from { opacity:1; transform:scale(1)    } to { opacity:0; transform:scale(0.97) } }
`;

const PdfElapsedTimer = () => {
  const [secs, setSecs] = React.useState(0);
  React.useEffect(() => {
    const t = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <span className="text-[10px] text-white/25">{secs > 0 ? `${secs}s elapsed` : "Starting…"}</span>
  );
};

const StatementPdfPreviewModal = React.memo(function StatementPdfPreviewModal({
  open, statementId, propertyLabel, periodStart, periodEnd, onClose, isSelfManaged = false,
}) {
  const [phase, setPhase]           = useState("idle"); // idle | loading | ready
  const [blobUrl, setBlobUrl]       = useState(null);
  const [filename, setFilename]     = useState("");
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [closing, setClosing]       = useState(false);
  const iframeRef = useRef(null);
  // Cache last-fetched PDF blob so re-opening the same statement is instant
  const blobCacheRef = useRef({ id: null, url: null, filename: null });

  // Cleanup cached blob URL on unmount
  useEffect(() => () => {
    if (blobCacheRef.current.url) window.URL.revokeObjectURL(blobCacheRef.current.url);
  }, []);

  // Every close goes through here (button, Esc, backdrop, load error): reset the view for the next
  // open (the blob stays in blobCacheRef so re-opening the same statement is instant), then tell
  // the parent.
  const finishClose = useCallback(() => {
    setBlobUrl(null);
    setFilename("");
    setPhase("idle");
    setIframeLoaded(false);
    setClosing(false);
    onClose();
  }, [onClose]);
  const finishCloseRef = useRef(finishClose);
  useEffect(() => { finishCloseRef.current = finishClose; }, [finishClose]);

  // Fetch PDF whenever the modal opens (cache hit = instant, cache miss = fetch)
  useEffect(() => {
    if (!open || !statementId) return;

    // Cache hit — same statement already fetched
    if (blobCacheRef.current.id === statementId && blobCacheRef.current.url) {
      setBlobUrl(`${blobCacheRef.current.url}#zoom=125`);
      setFilename(blobCacheRef.current.filename);
      setPhase("ready");
      setIframeLoaded(false);
      return;
    }

    let cancelled = false;
    setPhase("loading");
    setIframeLoaded(false);
    // shared with any other request for the same PDF already on its way (90s allowance for a
    // cold render); the server answers from its cache when this version was rendered before
    fetchDocumentBlob(`/statements/${statementId}/pdf`)
      .then(({ data, headers }) => {
        if (cancelled) return;
        // Revoke previous cached blob if different statement
        if (blobCacheRef.current.url && blobCacheRef.current.id !== statementId) {
          window.URL.revokeObjectURL(blobCacheRef.current.url);
        }
        const url = window.URL.createObjectURL(new Blob([data], { type: "application/pdf" }));
        const period = (periodStart || "").slice(0, 7);
        // the server names it "{Property} - Landlord Statement - {period} - {no}.pdf", like the Excel
        const fname = filenameFrom(headers?.["content-disposition"], `Statement-${(propertyLabel || "Property").replace(/\s+/g, "_")}-${period}.pdf`);
        blobCacheRef.current = { id: statementId, url, filename: fname };
        // #zoom=125 is display-only — forces the preview legible by default instead of
        // leaving the initial zoom to whatever auto-fit the browser's PDF viewer picks.
        // Kept off the cached/download URL (blobCacheRef.current.url stays the raw blob).
        setBlobUrl(`${url}#zoom=125`);
        setFilename(fname);
        setPhase("ready");
      })
      .catch((err) => {
        if (cancelled) return;
        toast.error(err?.response?.data?.message || "Failed to load statement PDF");
        finishCloseRef.current();
      });
    return () => { cancelled = true; };
  }, [open, statementId]); // eslint-disable-line

  // ESC key + body scroll lock
  const handleClose = useCallback(() => {
    if (closing) return;
    setClosing(true);
    setTimeout(finishClose, 190);
  }, [closing, finishClose]);

  useEffect(() => {
    if (!open) return;
    document.body.style.overflow = "hidden";
    const onKey = (e) => { if (e.key === "Escape") handleClose(); };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      document.removeEventListener("keydown", onKey);
    };
  }, [open, handleClose]);

  const handlePrint    = useCallback(() => iframeRef.current?.contentWindow?.print(), []);
  const handleDownload = useCallback(() => {
    const rawUrl = blobCacheRef.current.url;
    if (!rawUrl) return;
    const a = document.createElement("a");
    a.href = rawUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }, [filename]);

  const periodLabel = useMemo(
    () =>
      periodStart && periodEnd
        ? `${new Date(periodStart).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" })} – ${new Date(periodEnd).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" })}`
        : "",
    [periodStart, periodEnd]
  );

  if (!open && !closing) return null;

  return (
    <div
      className="fixed inset-0 z-[9999] flex flex-col"
      style={{ animation: `${closing ? "mlkPdfOut" : "mlkPdfIn"} 0.2s cubic-bezier(0.16,1,0.3,1) both` }}
    >
      <style>{PDF_MODAL_KEYFRAMES}</style>

      {/* Backdrop — click to close */}
      <div className="absolute inset-0 bg-black/80 backdrop-blur-sm" onClick={handleClose} aria-hidden="true" />

      {/* Panel */}
      <div className="relative z-10 flex h-full flex-col">

        {/* Toolbar */}
        <div className="flex flex-none items-center gap-3 border-b border-slate-200 bg-white px-4 py-2">
          <div className="flex min-w-0 flex-col">
            <span className="text-xs font-black uppercase tracking-widest text-slate-900">{isSelfManaged ? "Property Performance Statement" : "Landlord Statement"}</span>
            {(propertyLabel || periodLabel) && (
              <span className="truncate text-[10px] text-slate-500">
                {propertyLabel}{periodLabel ? ` · ${periodLabel}` : ""}
              </span>
            )}
          </div>

          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              disabled={!iframeLoaded}
              title="Print"
              className="inline-flex items-center gap-1.5 border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 transition-all hover:bg-slate-50 disabled:opacity-35"
            >
              <FaPrint size={11} /> Print
            </button>
            <button
              type="button"
              onClick={handleDownload}
              disabled={phase !== "ready"}
              title="Save PDF to device"
              className="inline-flex items-center gap-1.5 border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 transition-all hover:bg-slate-50 disabled:opacity-35"
            >
              <FaDownload size={11} /> Save PDF
            </button>
            <div className="mx-1 h-5 w-px bg-slate-200" />
            <button
              type="button"
              onClick={handleClose}
              title="Close (Esc)"
              className="inline-flex h-7 w-7 items-center justify-center text-slate-500 transition-all hover:bg-slate-100 hover:text-slate-900"
            >
              <FaTimes size={14} />
            </button>
          </div>
        </div>

        {/* PDF area */}
        <div className="relative min-h-0 flex-1 bg-slate-900 p-3">
          {(phase === "loading" || (blobUrl && !iframeLoaded)) && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 bg-slate-900">
              {/* Double-ring Milik loader */}
              <div className="relative h-10 w-10">
                <div
                  className="absolute inset-0 animate-spin"
                  style={{ border: "3px solid rgba(255,255,255,0.08)", borderTopColor: "#4ade80", borderRightColor: "#86efac", animationDuration: "0.9s" }}
                />
                <div
                  className="absolute inset-[9px] animate-spin"
                  style={{ border: "2px solid rgba(255,255,255,0.08)", borderBottomColor: "#4ade80", borderLeftColor: "#86efac", animationDuration: "0.6s", animationDirection: "reverse" }}
                />
              </div>
              <div className="flex flex-col items-center gap-1">
                <p className="text-[11px] font-semibold text-white/50">
                  {phase === "loading" ? "Generating PDF…" : "Loading preview…"}
                </p>
                {phase === "loading" && <PdfElapsedTimer />}
              </div>
            </div>
          )}
          {blobUrl && (
            <iframe
              ref={iframeRef}
              src={blobUrl}
              title="Statement PDF Preview"
              onLoad={() => setIframeLoaded(true)}
              className={`h-full w-full border-0 shadow-2xl transition-opacity duration-500 ${iframeLoaded ? "opacity-100" : "opacity-0"}`}
            />
          )}
        </div>
      </div>
    </div>
  );
});

export default StatementPdfPreviewModal;

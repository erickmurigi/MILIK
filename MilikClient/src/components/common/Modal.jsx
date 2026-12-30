import { useCallback, useEffect, useRef } from "react";
import { FaTimes } from "react-icons/fa";
import { useConfirmOrNative } from "../../context/ConfirmContext";

const SIZE_CLASSES = {
  sm: "max-w-md",
  md: "max-w-xl",
  lg: "max-w-2xl",
  wide: "max-w-3xl",
  extraWide: "max-w-5xl",
};

// What counts as typing inside the dialog: a real user edit, not a search box or a [data-no-dirty] block.
const isEdit = (event) => {
  const el = event.target;
  if (!(el instanceof Element) || el.closest("[data-no-dirty], [role='search']")) return false;
  if (event.type === "milik:edit") return true;
  if (!event.isTrusted) return false;
  return !(el.type === "search" || /^search/i.test(el.getAttribute("placeholder") || ""));
};

/**
 * Generic modal shell used across all modules.
 *
 * Props:
 *   title    {string|node} — header text
 *   icon     {node}        — optional icon rendered before the title
 *   onClose  {function}    — called when × or a click outside closes it
 *   children {node}        — body content
 *   footer   {node}        — optional button row rendered below body
 *   size     {string}      — "sm" | "md" (default) | "lg" | "wide" | "extraWide"
 *   wide     {boolean}    — max-w-3xl instead of max-w-xl (back-compat with size="wide")
 *   extraWide {boolean}    — max-w-5xl for very wide content (back-compat with size="extraWide")
 *   guardClose {boolean}   — default true: once something was typed, × / outside ask before closing
 *                            (the page's own Save/Cancel buttons close it without asking)
 */
const Modal = ({ title, icon, onClose, children, footer, size, wide, extraWide, guardClose = true }) => {
  const resolvedSize = size || (extraWide ? "extraWide" : wide ? "wide" : "md");
  const confirm = useConfirmOrNative();
  const typed = useRef(false);
  const asking = useRef(false);

  const onEdit = useCallback((event) => { if (isEdit(event)) typed.current = true; }, []);
  const requestClose = useCallback(async () => {
    if (!onClose || asking.current) return;
    if (guardClose && typed.current) {
      asking.current = true;
      const ok = await confirm({ title: "Discard changes?", message: "You typed something in this window. Close it and lose that?", confirmText: "Discard", cancelText: "Keep editing", isDangerous: true });
      asking.current = false;
      if (!ok) return;
    }
    onClose();
  }, [onClose, guardClose, confirm]);

  const panelRef = useRef(null);
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return undefined;
    panel.addEventListener("milik:edit", onEdit);
    return () => panel.removeEventListener("milik:edit", onEdit);
  }, [onEdit]);

  return (
    <div
      className="fixed inset-0 z-[130] flex items-start justify-center overflow-y-auto bg-slate-950/45 px-4 py-6 backdrop-blur-[2px] sm:items-center"
      onClick={requestClose}
    >
      <div
        ref={panelRef}
        onClick={(e) => e.stopPropagation()}
        onInput={onEdit}
        onChange={onEdit}
        className={`w-full border border-slate-200 bg-white shadow-2xl ${SIZE_CLASSES[resolvedSize] || SIZE_CLASSES.md}`}
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-[#0B3B2E] px-4 py-3 text-white">
          <h2 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wide">
            {icon}
            {title}
          </h2>
          <button
            type="button"
            onClick={requestClose}
            aria-label="Close"
            className="p-1 text-white/80 hover:bg-white/10 hover:text-white"
          >
            <FaTimes />
          </button>
        </div>
        <div className="max-h-[78vh] overflow-y-auto p-4">{children}</div>
        {footer && (
          <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};

export default Modal;

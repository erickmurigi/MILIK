/**
 * PortalMenu — a dropdown menu drawn on top of the page (React portal, fixed position), so it is
 * never clipped by a toolbar that scrolls sideways (overflow-x-auto clips absolutely-positioned
 * children). Closes on outside click, Escape, scroll or resize.
 *
 * Props:
 *  trigger   – ({ open, toggle, ref }) => element; attach `ref` to the button
 *  items     – [{ key, label, icon, onClick, disabled, reason, danger }]
 *  width     – menu width in px (default 224)
 *  align     – "right" (default) | "left": which edge of the trigger the menu lines up with
 *  direction – "down" (default) | "up": open above the trigger (for buttons at the bottom of a panel)
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export default function PortalMenu({ trigger, items = [], width = 224, align = "right", direction = "down" }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const btnRef = useRef(null);
  const menuRef = useRef(null);

  const close = useCallback(() => setOpen(false), []);
  // Measure the trigger as the menu opens (it closes on scroll/resize, so the spot can't go stale).
  const toggle = useCallback(() => {
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      const left = align === "right" ? r.right - width : r.left;
      setPos({
        ...(direction === "up" ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }),
        left: Math.max(8, Math.min(left, window.innerWidth - width - 8)),
      });
    }
    setOpen((v) => !v);
  }, [open, width, align, direction]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (menuRef.current?.contains(e.target) || btnRef.current?.contains(e.target)) return;
      close();
    };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [open, close]);

  return (
    <>
      {trigger({ open, toggle, ref: btnRef })}
      {open && createPortal(
        <div
          ref={menuRef}
          role="menu"
          style={{ position: "fixed", top: pos.top, bottom: pos.bottom, left: pos.left, width }}
          className="z-[1000] border border-slate-200 bg-white py-1 shadow-lg"
        >
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => { close(); item.onClick?.(); }}
              className={`flex w-full items-start gap-2 px-3 py-1.5 text-left text-[11px] font-semibold hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-400 disabled:hover:bg-white ${item.danger ? "text-red-700" : "text-slate-700"}`}
            >
              {item.icon ? <span className="mt-0.5 shrink-0">{item.icon}</span> : null}
              <span>
                {item.label}
                {item.disabled && item.reason ? <span className="block text-[10px] font-normal text-slate-400">{item.reason}</span> : null}
              </span>
            </button>
          ))}
        </div>,
        document.body
      )}
    </>
  );
}

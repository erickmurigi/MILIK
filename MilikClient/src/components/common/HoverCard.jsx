// A hover explanation card: opens beside its trigger on hover (or focus), rendered in a portal so
// scrolling tables and overflow never clip it. Content is any JSX — use it where a plain title
// tooltip can't explain a figure clearly.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const WIDTH = 320;

export default function HoverCard({ content, children, className = "", disabled = false }) {
  const anchorRef = useRef(null);
  const timer = useRef(null);
  const [pos, setPos] = useState(null);

  const open = useCallback(() => {
    if (disabled || !content) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const rect = anchorRef.current?.getBoundingClientRect();
      if (!rect) return;
      const left = Math.max(8, Math.min(rect.right - WIDTH, window.innerWidth - WIDTH - 8));
      const below = rect.bottom + 6;
      const placeAbove = below + 260 > window.innerHeight;
      setPos({ left, top: placeAbove ? undefined : below, bottom: placeAbove ? window.innerHeight - rect.top + 6 : undefined });
    }, 120);
  }, [content, disabled]);

  const close = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setPos(null), 80);
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!pos) return undefined;
    const hide = () => setPos(null);
    window.addEventListener("scroll", hide, true);
    return () => window.removeEventListener("scroll", hide, true);
  }, [pos]);

  return (
    <>
      <span ref={anchorRef} className={className} onMouseEnter={open} onMouseLeave={close} onFocus={open} onBlur={close} tabIndex={content ? 0 : undefined}>
        {children}
      </span>
      {pos && createPortal(
        <div
          role="tooltip"
          onMouseEnter={() => clearTimeout(timer.current)}
          onMouseLeave={close}
          style={{ position: "fixed", left: pos.left, top: pos.top, bottom: pos.bottom, width: WIDTH, zIndex: 9999 }}
          className="border border-slate-300 bg-white text-left text-[11px] leading-snug text-slate-700 shadow-xl"
        >
          {content}
        </div>,
        document.body
      )}
    </>
  );
}

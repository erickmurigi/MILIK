// A text box for anything people type in sentences: notes, descriptions, reasons, messages.
// It starts as one line, the same height as the other fields (h-7), so forms keep their thin look.
// It grows with the text up to `maxRows`, then scrolls, so a long note is never hidden in a single
// line the way a plain <input> hides it. Enter adds a new line.
// With `maxLength` it shows a quiet "120 / 500" counter once the text gets close to the limit.
import { forwardRef, useCallback, useLayoutEffect, useRef } from "react";

const LINE = 20; // text-sm line height (px)
const EDGE = 8;  // top + bottom padding (3px each) + 1px border each side

const base =
  "block w-full resize-none border border-slate-300 bg-white px-2.5 py-[3px] text-sm leading-5 text-slate-900 " +
  "placeholder:text-slate-500 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20 " +
  "disabled:bg-slate-50 disabled:text-slate-500";

const TextArea = forwardRef(function TextArea(
  { value = "", onChange, minRows = 1, maxRows = 6, maxLength, className = "", ...rest },
  outerRef,
) {
  const innerRef = useRef(null);
  const setRef = useCallback((el) => {
    innerRef.current = el;
    if (typeof outerRef === "function") outerRef(el);
    else if (outerRef) outerRef.current = el;
  }, [outerRef]);

  // fit the height to the text, between minRows and maxRows
  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    el.style.height = "auto";
    const min = minRows * LINE + EDGE;
    const max = maxRows * LINE + EDGE;
    const next = Math.min(max, Math.max(min, el.scrollHeight + 2));
    el.style.height = `${next}px`;
    el.style.overflowY = el.scrollHeight + 2 > max ? "auto" : "hidden";
  }, [value, minRows, maxRows]);

  const length = String(value ?? "").length;
  const showCount = maxLength > 0 && length >= maxLength * 0.8;

  return (
    <div className="relative">
      <textarea
        ref={setRef}
        rows={minRows}
        value={value ?? ""}
        onChange={onChange}
        maxLength={maxLength}
        className={`${base} ${showCount ? "pr-16" : ""} ${className}`}
        {...rest}
      />
      {showCount && (
        <span className={`pointer-events-none absolute bottom-1 right-2 text-[10px] tabular-nums ${length >= maxLength ? "text-red-600" : "text-slate-400"}`}>
          {length} / {maxLength}
        </span>
      )}
    </div>
  );
});

export default TextArea;

import { useEffect, useLayoutEffect, useRef, useState } from "react";

// Drop-in replacement for `<input type="number">` on money fields: shows
// thousands-separated formatting live, while typing — not just on blur —
// by reformatting on every keystroke and repositioning the cursor by digit
// count (comma/full-stop are not "positions", only digits are) so it never
// jumps to the end mid-edit. Full 2dp rounding (KES 27,000.00) is applied
// only at rest (formatDisplay, on blur) so a decimal still being typed is
// never prematurely padded/truncated.
//
// onChange fires exactly like a normal input's onChange — `e.target.value` is
// the raw numeric string (no commas) — so existing `(e) => fc(field, e.target.value)`
// handlers work unchanged; only the <input> element itself needs swapping.
const toRaw = (v) => String(v ?? "").replace(/,/g, "");

const formatDisplay = (v) => {
  const raw = toRaw(v);
  if (raw === "" || raw === "-") return raw;
  const n = Number(raw);
  if (!Number.isFinite(n)) return raw;
  return n.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

// Thousands-separates the integer part only; leaves whatever decimal digits have been typed so far
// exactly as typed (no padding, no rounding) — mid-keystroke entry of the decimal portion must never
// be disturbed by this.
const formatLive = (raw) => {
  if (raw === "" || raw === "-" || raw === ".") return raw;
  const [intPart, ...rest] = raw.split(".");
  const n = intPart === "" ? "" : Number(intPart).toLocaleString("en-KE");
  return rest.length ? `${n}.${rest.join("")}` : n;
};

const CurrencyInput = ({
  value,
  onChange,
  prefix = "KES",
  placeholder = "0.00",
  disabled,
  name,
  className = "",
  inputClassName,
  ...props
}) => {
  const [focused, setFocused] = useState(false);
  const [raw, setRaw] = useState(toRaw(value));
  const inputRef = useRef(null);
  const pendingCursorDigits = useRef(null);

  useEffect(() => {
    if (!focused) setRaw(toRaw(value));
  }, [value, focused]);

  const liveDisplay = formatLive(raw);

  // Runs after the reformatted string lands in the DOM — restores the cursor to sit after the same
  // count of digits it was after before this keystroke, regardless of how many commas shifted around it.
  useLayoutEffect(() => {
    if (pendingCursorDigits.current == null || !inputRef.current) return;
    const target = pendingCursorDigits.current;
    pendingCursorDigits.current = null;
    let count = 0;
    let pos = 0;
    for (; pos < liveDisplay.length && count < target; pos++) {
      if (/[0-9.]/.test(liveDisplay[pos])) count++;
    }
    inputRef.current.setSelectionRange(pos, pos);
  }, [liveDisplay]);

  const handleChange = (e) => {
    const input = e.target;
    const cursorPos = input.selectionStart ?? input.value.length;
    const digitsBeforeCursor = input.value.slice(0, cursorPos).replace(/[^0-9.]/g, "").length;

    let next = input.value.replace(/[^0-9.]/g, "");
    const parts = next.split(".");
    if (parts.length > 2) next = `${parts[0]}.${parts.slice(1).join("")}`;

    pendingCursorDigits.current = digitsBeforeCursor;
    setRaw(next);
    // Forward `name` so generic name-keyed handlers (e.target.name) keep working unchanged.
    onChange?.({ target: { name, value: next } });
  };

  const displayValue = focused ? liveDisplay : formatDisplay(value);

  return (
    <div className={`relative ${className}`}>
      {prefix && (
        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-slate-400">
          {prefix}
        </span>
      )}
      <input
        ref={inputRef}
        type="text"
        inputMode="decimal"
        name={name}
        value={displayValue}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={handleChange}
        placeholder={placeholder}
        disabled={disabled}
        className={
          inputClassName ||
          `h-7 w-full border bg-white text-sm text-slate-900 placeholder:text-slate-500 outline-none transition border-slate-300 focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20 text-right tabular-nums ${prefix ? "pl-10" : "px-2.5"} pr-2.5`
        }
        {...props}
      />
    </div>
  );
};

export default CurrencyInput;

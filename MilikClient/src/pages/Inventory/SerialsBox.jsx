// The one serial-number box for serial-tracked products (phones, laptops, TVs), used by every stock
// screen: PO receive, stock entry, transfers, stock take, the till and its returns.
//   mode "enter"  type or scan serials (Enter adds one; a pasted list adds many), each removable with ×;
//                 no scanner: "Fill a range" (boxed stock numbered in sequence) or "Load file" (the supplier's
//                 list as Excel / .csv — the Serial / IMEI column — or copy that column from Excel and paste it)
//   mode "pick"   tick units from a list: the units in stock at a location (fetched + cached per
//                 product/location), or a given list (a sale's units for a return, a transfer's units)
// The count shows live against `need` when the screen has a fixed quantity.
import React, { useMemo, useRef, useState } from "react";
import { FaTimes } from "react-icons/fa";
import { toast } from "react-toastify";
import Modal from "../../components/common/Modal";
import { tableInputClass, footerBtn, footerPrimary } from "./invUi";
import { apiError } from "./invHelpers";
import { useInStockSerials } from "./invStockPickers";

/** Trims, upper-cases, splits a pasted list and drops blanks (same rules as the server). */
const cleanSerialList = (text) =>
  String(text || "").split(/[\n\r,;\t]+/).map((s) => s.trim().toUpperCase()).filter(Boolean);

/** count serials after `first`, counting up its last run of digits and keeping the zeros: SN0098 → SN0099, SN0100… */
const serialRange = (first, count) => {
  const start = String(first || "").trim().toUpperCase();
  const m = start.match(/^(.*?)(\d+)([^\d]*)$/);
  if (!m || !(count > 0)) return [];
  const [, head, digits, tail] = m;
  const n0 = BigInt(digits); // IMEIs are 15 digits: past safe integers
  return Array.from({ length: Math.min(count, 5000) }, (_, i) => `${head}${(n0 + BigInt(i)).toString().padStart(digits.length, "0")}${tail}`);
};

/**
 * Serials from the supplier's list (.xlsx / .xls / .csv / .txt): the column headed Serial / IMEI / S/N when
 * there is one (so a "Lenovo X380" product column isn't taken for serials), else the first column.
 * The Excel reader loads only when a file is picked.
 */
const readSerialFile = async (file) => {
  const XLSX = await import("xlsx");
  const book = XLSX.read(await file.arrayBuffer(), { type: "array", raw: true });
  const rows = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1, raw: false, defval: "" });
  const head = (rows[0] || []).map((c) => String(c).trim());
  const col = head.findIndex((c) => /serial|imei|s\/n/i.test(c));
  const body = col >= 0 ? rows.slice(1) : rows;
  const at = col >= 0 ? col : Math.max(0, (rows.find((r) => r.some((c) => String(c).trim())) || []).findIndex((c) => String(c).trim()));
  return cleanSerialList(body.map((r) => r[at] ?? "").join("\n")).filter((x) => /\d/.test(x));
};

const linkBtn = "text-[11px] font-bold text-[#0B3B2E] hover:underline disabled:text-slate-400 disabled:no-underline";

/** "Fill a range": first serial + how many → the list, shown before it's added. */
const RangeForm = ({ left, onAdd, onClose }) => {
  const [first, setFirst] = useState("");
  const [count, setCount] = useState(left > 0 ? String(left) : "");
  const list = serialRange(first, Number(count));
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5 border border-slate-200 bg-white px-2 py-1.5">
      <span className="text-[11px] font-semibold text-slate-700">First serial</span>
      <input autoFocus className={`${tableInputClass} w-44`} value={first} onChange={(e) => setFirst(e.target.value)} placeholder="e.g. LNV-0001"
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (list.length) onAdd(list); } }} />
      <span className="text-[11px] font-semibold text-slate-700">How many</span>
      <input type="number" min="1" className={`${tableInputClass} w-16 text-right tabular-nums`} value={count} onChange={(e) => setCount(e.target.value)} />
      <span className="min-w-0 flex-1 truncate text-[11px] text-slate-500">
        {first && !list.length ? "The serial must end in a number" : list.length ? `${list[0]} → ${list[list.length - 1]}` : "Only for serials printed in sequence. IMEIs aren't: paste those."}
      </span>
      <button type="button" disabled={!list.length} onClick={() => onAdd(list)} className="h-6 border border-[#0B3B2E] bg-[#0B3B2E] px-2 text-[11px] font-bold text-white disabled:opacity-50">Add {list.length || ""}</button>
      <button type="button" onClick={onClose} className="h-6 border border-slate-300 bg-white px-2 text-[11px] font-bold text-slate-700">Close</button>
    </div>
  );
};

const CountTag = ({ count, need }) => {
  const tone = need == null ? "text-slate-700" : count === need ? "text-emerald-700" : "text-red-600";
  return (
    <span className={`font-bold tabular-nums ${tone}`}>
      {count}{need != null ? ` of ${need}` : ""} {need == null && count === 1 ? "unit" : need == null ? "units" : ""}
    </span>
  );
};

const EnterBox = ({ value, onChange, disabled, placeholder, need }) => {
  const [text, setText] = useState("");
  const [ranging, setRanging] = useState(false);
  const fileRef = useRef(null);
  const addList = (incoming) => {
    if (!incoming.length) return;
    const have = new Set(value);
    const next = [...value];
    let dup = 0;
    for (const s of incoming) { if (have.has(s)) dup += 1; else { have.add(s); next.push(s); } }
    onChange(next);
    if (dup) toast.info(`${dup} serial number(s) were already on the list and were skipped`);
    if (need != null && next.length > need) toast.warn(`${next.length} serials for ${need} unit(s): remove the extra ones`);
  };
  const add = (raw) => { addList(cleanSerialList(raw)); setText(""); };
  const loadFile = async (file) => {
    if (!file) return;
    if (file.size > 5_000_000) { toast.error("That file is too big for a serial list"); return; }
    try {
      const list = await readSerialFile(file);
      if (!list.length) toast.error("No serial numbers found in that file");
      else addList(list);
    } catch {
      toast.error("Could not read that file. Save it as Excel (.xlsx) or .csv and try again");
    }
  };
  const left = need != null ? Math.max(0, need - value.length) : 0;
  return (
    <>
      <input
        className={tableInputClass}
        value={text}
        disabled={disabled}
        placeholder={placeholder || "Scan or type a serial / IMEI, then Enter. Paste a list to add many."}
        onChange={(e) => {
          const v = e.target.value;
          if (/[\n,;\t]/.test(v)) add(v); else setText(v);
        }}
        onPaste={(e) => {
          const v = e.clipboardData.getData("text");
          if (/[\n\r,;\t]/.test(v)) { e.preventDefault(); add(`${text}${v}`); }
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); add(text); }
        }}
        onBlur={() => text.trim() && add(text)}
      />
      {!disabled && (
        <div className="mt-0.5 flex items-center gap-3">
          <button type="button" onClick={() => setRanging((v) => !v)} className={linkBtn}>Fill a range</button>
          <button type="button" onClick={() => fileRef.current?.click()} className={linkBtn} title="The supplier's list as Excel (.xlsx) or .csv: the column headed Serial or IMEI is used">Load file</button>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv,.txt" className="hidden" onChange={(e) => { loadFile(e.target.files?.[0]); e.target.value = ""; }} />
          {value.length > 0 && <button type="button" onClick={() => onChange([])} className="text-[11px] font-bold text-red-700 hover:underline">Clear all</button>}
          <span className="text-[10px] text-slate-500">Tip: copy the serial column from the supplier's Excel / PDF and paste it in the box.</span>
        </div>
      )}
      {ranging && <RangeForm left={left} onAdd={(list) => { addList(list); setRanging(false); }} onClose={() => setRanging(false)} />}
      {value.length > 0 && (
        <div className="mt-1 flex max-h-28 flex-wrap gap-1 overflow-y-auto">
          {value.map((s) => (
            <span key={s} className="inline-flex h-5 items-center gap-1 border border-slate-300 bg-slate-50 pl-1.5 text-[11px] font-semibold tabular-nums text-slate-800">
              {s}
              {!disabled && (
                <button type="button" title="Remove" onClick={() => onChange(value.filter((x) => x !== s))} className="flex h-full items-center px-1 text-slate-500 hover:bg-red-50 hover:text-red-700">
                  <FaTimes size={8} />
                </button>
              )}
            </span>
          ))}
        </div>
      )}
    </>
  );
};

const PickBox = ({ value, onChange, options, loading, error, disabled, max }) => {
  const [search, setSearch] = useState("");
  const picked = useMemo(() => new Set(value), [value]);
  const shown = useMemo(() => {
    const q = search.trim().toUpperCase();
    return q ? options.filter((s) => s.includes(q)) : options;
  }, [options, search]);
  const full = max != null && value.length >= max;
  const toggle = (s) => {
    if (picked.has(s)) onChange(value.filter((x) => x !== s));
    else if (!full) onChange([...value, s]);
  };
  const SHOW = 300;
  return (
    <>
      <div className="flex items-center gap-1">
        <input
          className={tableInputClass}
          value={search}
          disabled={disabled}
          placeholder="Search or scan a serial"
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            const hit = options.find((s) => s === search.trim().toUpperCase());
            if (hit) { toggle(hit); setSearch(""); }
          }}
        />
        <button type="button" disabled={disabled || !shown.length} onClick={() => {
          const add = shown.filter((s) => !picked.has(s));
          onChange([...value, ...(max != null ? add.slice(0, Math.max(0, max - value.length)) : add)]);
        }} className="h-7 shrink-0 border border-slate-300 bg-white px-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">All</button>
        <button type="button" disabled={disabled || !value.length} onClick={() => onChange([])} className="h-7 shrink-0 border border-slate-300 bg-white px-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">None</button>
      </div>
      <div className="mt-1 max-h-40 overflow-y-auto border border-slate-200">
        {loading ? <p className="px-2 py-1 text-[11px] text-slate-500">Loading units…</p>
          : error ? <p className="px-2 py-1 text-[11px] text-red-600">{error}</p>
          : !options.length ? <p className="px-2 py-1 text-[11px] text-slate-500">No units in stock here.</p>
          : !shown.length ? <p className="px-2 py-1 text-[11px] text-slate-500">No serial matches.</p>
          : (
            <div className="grid grid-cols-2 sm:grid-cols-3">
              {shown.slice(0, SHOW).map((s) => (
                <label key={s} className={`flex h-6 cursor-pointer items-center gap-1.5 truncate px-2 text-[11px] tabular-nums hover:bg-slate-50 ${picked.has(s) ? "font-bold text-slate-900" : "text-slate-700"}`}>
                  <input type="checkbox" className="h-3 w-3 accent-[#0B3B2E]" checked={picked.has(s)} disabled={disabled || (!picked.has(s) && full)} onChange={() => toggle(s)} />
                  {s}
                </label>
              ))}
            </div>
          )}
        {shown.length > SHOW && <p className="px-2 py-0.5 text-[10px] text-slate-500">+{shown.length - SHOW} more: search to narrow.</p>}
      </div>
    </>
  );
};

/**
 * Props: mode "enter" | "pick", value (string[]), onChange(string[]), need (expected count, optional),
 * label, disabled, max (pick: most that can be ticked)
 * pick only: options (string[]) — or product + location (+ pos) to load the units in stock there;
 * exclude (string[]): units already used elsewhere (another cart line), hidden unless ticked here
 */
const SerialsBox = ({ mode = "enter", value = [], onChange, need, label = "Serial numbers", disabled, max, options, exclude, product, location, pos, cashierToken, placeholder, className = "" }) => {
  const fetchIt = mode === "pick" && !options;
  const q = useInStockSerials(product, location, { pos, cashierToken, enabled: fetchIt });
  const raw = options || q.data;
  const list = useMemo(() => {
    const all = raw || [];
    if (!exclude?.length) return all;
    const out = new Set(exclude);
    return all.filter((s) => !out.has(s) || value.includes(s));
  }, [raw, exclude, value]);
  return (
    <div className={className}>
      <div className="mb-0.5 flex items-center gap-2 text-[10px] uppercase tracking-wide text-slate-600">
        <span className="font-black">{label}</span>
        <CountTag count={value.length} need={need} />
        {mode === "pick" && list.length > 0 && <span className="normal-case tracking-normal text-slate-500">· {list.length} to pick from</span>}
      </div>
      {mode === "pick"
        ? <PickBox value={value} onChange={onChange} options={list} loading={fetchIt && q.isLoading} error={q.error ? apiError(q.error, "Could not load the units") : ""} disabled={disabled} max={max} />
        : <EnterBox value={value} onChange={onChange} disabled={disabled} placeholder={placeholder} need={need} />}
    </div>
  );
};

/** Pick units in a modal (the till: "which unit?"). onDone(serials) with the ticked ones. */
export const SerialPickModal = ({ title, product, location, pos, cashierToken, options, initial = [], exclude, onClose, onDone, doneLabel = "Add" }) => {
  const [value, setValue] = useState(initial);
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          <button type="button" onClick={() => onDone(value)} className={footerPrimary}>{doneLabel} · {value.length}</button>
        </>
      }
    >
      <SerialsBox mode="pick" value={value} onChange={setValue} options={options} product={product} location={location} pos={pos} cashierToken={cashierToken} exclude={exclude} label="Which units?" />
    </Modal>
  );
};

export default SerialsBox;

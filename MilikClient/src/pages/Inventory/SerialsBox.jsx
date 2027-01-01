// The one serial-number box for serial-tracked products (phones, laptops, TVs), used by every stock
// screen: PO receive, stock entry, transfers, stock take, the till and its returns.
//   mode "enter"  type or scan serials (Enter adds one; a pasted list adds many), each removable with ×;
//                 no scanner: "Fill a range" (boxed stock numbered in sequence) or "Load file" (the supplier's
//                 list as Excel / .csv — the Serial / IMEI column — or copy that column from Excel and paste it)
//                 `incoming` (units arriving: a delivery, opening stock) adds the product's unit-number rules:
//                   imei       15 digits with a valid check digit
//                   dual_imei  scanned in pairs: IMEI 1, then IMEI 2 → one phone ("IMEI1/IMEI2")
//                 and the product's own barcode / SKU is refused (the box barcode scanned by mistake). Each unit is
//                 checked with the server as it's added (already in stock, on another phone…): red = blocks,
//                 amber = worth a look. `onIssues(n)` tells the screen how many red ones there are.
//   mode "pick"   tick units from a list: the units in stock at a location (fetched + cached per
//                 product/location), or a given list (a sale's units for a return, a transfer's units).
//                 A dual-SIM phone is found by either IMEI.
// The count shows live against `need` when the screen has a fixed quantity.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { FaTimes } from "react-icons/fa";
import { toast } from "react-toastify";
import Modal from "../../components/common/Modal";
import { tableInputClass, footerBtn, footerPrimary } from "./invUi";
import { apiError } from "./invHelpers";
import { inventoryApi } from "../../services/inventoryApi";
import { useInStockSerials, useSerialProductInfo } from "./invStockPickers";
import { isImei, pairParts, unitLabel } from "./serialUtils";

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

// a short tone for each scan: high = taken, low buzz = refused (staff needn't watch the screen)
let audio;
const beep = (ok) => {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.type = ok ? "sine" : "square";
    o.frequency.value = ok ? 1250 : 200;
    g.gain.value = ok ? 0.04 : 0.06;
    o.connect(g); g.connect(audio.destination);
    o.start(); o.stop(audio.currentTime + (ok ? 0.06 : 0.28));
  } catch { /* no sound available */ }
};

/**
 * The supplier's list (.xlsx / .xls / .csv / .txt) as rows of codes:
 *   dual   the columns headed IMEI 1 / IMEI 2 → [[imei1, imei2], …] (one phone a row)
 *   else   the column headed Serial / IMEI / S/N when there is one (so a "Lenovo X380" product column isn't taken
 *          for serials), else the first column → [[code], …]
 * The Excel reader loads only when a file is picked.
 */
const readSerialFile = async (file, dual) => {
  const XLSX = await import("xlsx");
  const book = XLSX.read(await file.arrayBuffer(), { type: "array", raw: true });
  const rows = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1, raw: false, defval: "" });
  const head = (rows[0] || []).map((c) => String(c).trim());
  const cell = (r, i) => String(r[i] ?? "").trim().toUpperCase();
  if (dual) {
    const c2 = head.findIndex((c) => /imei\s*[-_ ]?\s*2|second\s*imei/i.test(c));
    const c1 = head.findIndex((c, i) => i !== c2 && /imei\s*[-_ ]?\s*1|^imei$|first\s*imei|serial|s\/n/i.test(c));
    if (c1 >= 0 && c2 >= 0) return rows.slice(1).map((r) => [cell(r, c1), cell(r, c2)].filter(Boolean)).filter((r) => r.length);
  }
  const col = head.findIndex((c) => /serial|imei|s\/n/i.test(c));
  const body = col >= 0 ? rows.slice(1) : rows;
  const at = col >= 0 ? col : Math.max(0, (rows.find((r) => r.some((c) => String(c).trim())) || []).findIndex((c) => String(c).trim()));
  return cleanSerialList(body.map((r) => r[at] ?? "").join("\n")).filter((x) => /\d/.test(x)).map((x) => [x]);
};

/** Pasted text as rows of codes. dual: a line with two numbers (two Excel columns, or "A/B") is one phone;
 *  otherwise the usual list rules (a serial may hold a space or a slash). */
const pastedRows = (text, dual) =>
  String(text || "").split(/[\n\r]+/)
    .map((line) => (dual ? line.split(/[\t,;/| ]+/).map((s) => s.trim().toUpperCase()).filter(Boolean) : cleanSerialList(line)))
    .filter((r) => r.length);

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

const CountTag = ({ count, need, noun }) => {
  const tone = need == null ? "text-slate-700" : count === need ? "text-emerald-700" : "text-red-600";
  return (
    <span className={`font-bold tabular-nums ${tone}`}>
      {count}{need != null ? ` of ${need}` : ""} {need == null ? (count === 1 ? noun : `${noun}s`) : ""}
    </span>
  );
};

/** Checks the units with the server as they're added (debounced; read-only) → Map(entry → { problem, warning }). */
const useServerCheck = (product, value, enabled) => {
  const [checks, setChecks] = useState(() => new Map());
  const key = enabled && product && value.length ? `${product}|${value.join(",")}` : "";
  useEffect(() => {
    if (!key) return undefined;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      inventoryApi.checkSerials({ product, serials: value }, { signal: ctrl.signal })
        .then((d) => setChecks(new Map((d?.results || []).map((r) => [r.input, r]))))
        .catch(() => { /* the server checks again when the delivery is posted */ });
    }, 450);
    return () => { clearTimeout(t); ctrl.abort(); };
    // value is captured by `key`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, product]);
  return key ? checks : null;
};

const EnterBox = ({ value, onChange, disabled, placeholder, need, kind, info, product, incoming, onIssues }) => {
  const [text, setText] = useState("");
  const [half, setHalf] = useState(""); // dual-SIM: IMEI 1 waiting for its IMEI 2
  const [ranging, setRanging] = useState(false);
  const fileRef = useRef(null);
  const inputRef = useRef(null);
  const rules = incoming ? kind : "serial";
  const dual = rules === "dual_imei";
  const noun = dual ? "phone" : "unit";

  const checks = useServerCheck(product, value, incoming && !!product);
  const issues = useMemo(() => (checks ? value.filter((v) => checks.get(v)?.problem) : []), [checks, value]);
  const warnings = useMemo(() => (checks ? value.filter((v) => !checks.get(v)?.problem && checks.get(v)?.warning) : []), [checks, value]);
  // the screen's callback through a ref: an inline function would re-run these every render
  const issuesCb = useRef(onIssues);
  useEffect(() => { issuesCb.current = onIssues; });
  useEffect(() => { issuesCb.current?.(issues.length); }, [issues.length]);
  useEffect(() => () => issuesCb.current?.(0), []);

  /** Why a code can't be a new unit here ("" when it can). */
  const localProblem = (code) => {
    if (!incoming) return "";
    if (info?.barcode && code === String(info.barcode).trim().toUpperCase()) return `${code} is the product's own barcode. Scan the serial / IMEI barcode`;
    if (info?.sku && code === String(info.sku).toUpperCase()) return `${code} is the product's SKU`;
    if (rules !== "serial" && !isImei(code)) return /^\d{15}$/.test(code) ? `${code}: wrong check digit. Scan it again` : `${code} is not an IMEI (15 digits)`;
    return "";
  };

  /** Rows of codes → units: a row of two is a phone (dual); single codes pair up in order with the waiting IMEI 1. */
  const addRows = (rows, { scan = false } = {}) => {
    const have = new Set(value.flatMap(pairParts));
    const next = [...value];
    const refused = [];
    let dup = 0;
    let odd = 0; // pairs whose IMEIs don't look like one phone
    let wait = half;
    const ok = (code) => {
      const why = localProblem(code);
      if (why) { refused.push(why); return false; }
      if (code === wait) { refused.push(`${code}: IMEI 1 and IMEI 2 are the same number. Scan the other IMEI`); return false; }
      if (have.has(code)) { dup += 1; return false; }
      return true;
    };
    const pushPair = (a, b) => {
      if (a === b) { refused.push(`${a}: IMEI 1 and IMEI 2 are the same number. Scan the other IMEI`); return; }
      if (a.slice(0, 8) !== b.slice(0, 8)) odd += 1;
      have.add(a); have.add(b); next.push(`${a}/${b}`);
    };
    for (const row of rows) {
      if (!dual) {
        for (const code of row) if (ok(code)) { have.add(code); next.push(code); }
        continue;
      }
      if (row.length === 2 && !wait) {
        const [a, b] = row;
        if (a === b) { refused.push(`${a}: IMEI 1 and IMEI 2 are the same number`); continue; }
        if (ok(a) && ok(b)) pushPair(a, b);
        continue;
      }
      for (const code of row) {
        if (!ok(code)) continue;
        if (!wait) wait = code;
        else { pushPair(wait, code); wait = ""; }
      }
    }
    if (next.length !== value.length) onChange(next);
    setHalf(wait);
    if (scan) beep(!refused.length && !dup);
    if (refused.length) toast.error(refused.length === 1 ? refused[0] : `${refused.length} numbers not added. First: ${refused[0]}`);
    if (dup) toast.info(`${dup} number(s) were already on the list and were skipped`);
    if (odd) toast.warn(odd === 1 ? "These two IMEIs don't look like the same phone (they start differently). Check the box" : `${odd} phones have IMEIs that start differently. Check those boxes`);
    if (need != null && next.length > need) toast.warn(`${next.length} ${noun}s for ${need}: remove the extra ones`);
  };
  const add = (raw, scan = false) => { addRows(pastedRows(raw, dual), { scan }); setText(""); };
  const loadFile = async (file) => {
    if (!file) return;
    if (file.size > 5_000_000) { toast.error("That file is too big for a serial list"); return; }
    try {
      const rows = await readSerialFile(file, dual);
      if (!rows.length) toast.error("No serial numbers found in that file");
      else addRows(rows);
    } catch {
      toast.error("Could not read that file. Save it as Excel (.xlsx) or .csv and try again");
    }
  };
  const left = need != null ? Math.max(0, need - value.length) : 0;
  const hint = dual
    ? half ? `Phone ${value.length + 1}${need != null ? ` of ${need}` : ""}: now scan IMEI 2` : `Phone ${value.length + 1}${need != null ? ` of ${need}` : ""}: scan IMEI 1, then IMEI 2. Paste both columns to add many.`
    : placeholder || (rules === "imei" ? "Scan or type each IMEI, then Enter. Paste a list to add many." : "Scan or type a serial / IMEI, then Enter. Paste a list to add many.");
  const tone = (v) => {
    const c = checks?.get(v);
    return c?.problem ? "border-red-400 bg-red-50 text-red-800" : c?.warning ? "border-amber-400 bg-amber-50 text-amber-900" : "border-slate-300 bg-slate-50 text-slate-800";
  };
  return (
    <>
      <input
        ref={inputRef}
        className={tableInputClass}
        value={text}
        disabled={disabled}
        placeholder={hint}
        onChange={(e) => {
          const v = e.target.value;
          if (/[\n,;\t]/.test(v)) add(v); else setText(v);
        }}
        onPaste={(e) => {
          const v = e.clipboardData.getData("text");
          if (/[\n\r,;\t]/.test(v)) { e.preventDefault(); add(`${text}${v}`); }
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); if (text.trim()) add(text, true); }
        }}
        onBlur={() => text.trim() && add(text)}
      />
      {half && (
        <div className="mt-0.5 flex items-center gap-2 text-[11px]">
          <span className="font-semibold text-slate-700">IMEI 1 <span className="tabular-nums">{half}</span> · waiting for IMEI 2</span>
          <button type="button" onClick={() => { setHalf(""); inputRef.current?.focus(); }} className="font-bold text-red-700 hover:underline">Cancel</button>
        </div>
      )}
      {!disabled && (
        <div className="mt-0.5 flex items-center gap-3">
          {rules === "serial" && <button type="button" onClick={() => setRanging((v) => !v)} className={linkBtn}>Fill a range</button>}
          <button type="button" onClick={() => fileRef.current?.click()} className={linkBtn} title={dual ? "The supplier's list as Excel (.xlsx) or .csv: the columns headed IMEI 1 and IMEI 2 are used" : "The supplier's list as Excel (.xlsx) or .csv: the column headed Serial or IMEI is used"}>Load file</button>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv,.txt" className="hidden" onChange={(e) => { loadFile(e.target.files?.[0]); e.target.value = ""; }} />
          {(value.length > 0 || half) && <button type="button" onClick={() => { onChange([]); setHalf(""); }} className="text-[11px] font-bold text-red-700 hover:underline">Clear all</button>}
          <span className="truncate text-[10px] text-slate-500">
            {dual ? "Tip: copy the IMEI 1 and IMEI 2 columns together from the supplier's Excel and paste them in the box." : "Tip: copy the serial column from the supplier's Excel / PDF and paste it in the box."}
          </span>
        </div>
      )}
      {ranging && <RangeForm left={left} onAdd={(list) => { addRows(list.map((x) => [x])); setRanging(false); }} onClose={() => setRanging(false)} />}
      {value.length > 0 && (
        <div className="mt-1 flex max-h-28 flex-wrap gap-1 overflow-y-auto">
          {value.map((s) => {
            const c = checks?.get(s);
            return (
              <span key={s} title={c?.problem || c?.warning || undefined} className={`inline-flex h-5 items-center gap-1 border pl-1.5 text-[11px] font-semibold tabular-nums ${tone(s)}`}>
                {unitLabel(s)}
                {!disabled && (
                  <button type="button" title="Remove" onClick={() => onChange(value.filter((x) => x !== s))} className="flex h-full items-center px-1 text-slate-500 hover:bg-red-50 hover:text-red-700">
                    <FaTimes size={8} />
                  </button>
                )}
              </span>
            );
          })}
        </div>
      )}
      {(issues.length > 0 || warnings.length > 0) && (
        <div className="mt-1 space-y-0.5 text-[11px]">
          {issues.slice(0, 5).map((v) => <p key={v} className="truncate text-red-700"><b className="tabular-nums">{unitLabel(v)}</b> · {checks.get(v).problem}</p>)}
          {issues.length > 5 && <p className="text-red-700">+{issues.length - 5} more marked in red</p>}
          {warnings.slice(0, 3).map((v) => <p key={v} className="truncate text-amber-800"><b className="tabular-nums">{unitLabel(v)}</b> · {checks.get(v).warning}</p>)}
        </div>
      )}
    </>
  );
};

const PickBox = ({ value, onChange, options, seconds, loading, error, disabled, max }) => {
  const [search, setSearch] = useState("");
  const picked = useMemo(() => new Set(value), [value]);
  const second = (s) => seconds?.[s] || "";
  const shown = useMemo(() => {
    const q = search.trim().toUpperCase();
    return q ? options.filter((s) => s.includes(q) || (seconds?.[s] || "").includes(q)) : options;
  }, [options, seconds, search]);
  const full = max != null && value.length >= max;
  const toggle = (s) => {
    if (picked.has(s)) onChange(value.filter((x) => x !== s));
    else if (!full) onChange([...value, s]);
  };
  const SHOW = 300;
  const anyDual = !!seconds && Object.keys(seconds).length > 0;
  return (
    <>
      <div className="flex items-center gap-1">
        <input
          className={tableInputClass}
          value={search}
          disabled={disabled}
          placeholder={anyDual ? "Search or scan either IMEI" : "Search or scan a serial"}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            const q = search.trim().toUpperCase();
            const hit = options.find((s) => s === q || second(s) === q);
            beep(!!hit);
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
            <div className={`grid ${anyDual ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-2 sm:grid-cols-3"}`}>
              {shown.slice(0, SHOW).map((s) => (
                <label key={s} title={second(s) ? `IMEI 1 ${s} · IMEI 2 ${second(s)}` : undefined} className={`flex h-6 cursor-pointer items-center gap-1.5 truncate px-2 text-[11px] tabular-nums hover:bg-slate-50 ${picked.has(s) ? "font-bold text-slate-900" : "text-slate-700"}`}>
                  <input type="checkbox" className="h-3 w-3 accent-[#0B3B2E]" checked={picked.has(s)} disabled={disabled || (!picked.has(s) && full)} onChange={() => toggle(s)} />
                  {s}{second(s) && <span className="font-normal text-slate-500">· {second(s)}</span>}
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
 * enter only: product + incoming (units arriving: the product's unit-number rules + the server check),
 *   onIssues(n) — how many units are marked red (the screen blocks posting while n > 0)
 * pick only: options (string[]) + seconds ({ IMEI1: IMEI2 }) — or product + location (+ pos) to load the units in
 * stock there; exclude (string[]): units already used elsewhere (another cart line), hidden unless ticked here
 */
const SerialsBox = ({ mode = "enter", value = [], onChange, need, label = "Serial numbers", disabled, max, options, seconds, exclude, product, location, pos, cashierToken, placeholder, incoming, onIssues, className = "" }) => {
  const fetchIt = mode === "pick" && !options;
  const q = useInStockSerials(product, location, { pos, cashierToken, enabled: fetchIt });
  const raw = options || q.data?.list;
  const pairs = options ? seconds : q.data?.seconds;
  const list = useMemo(() => {
    const all = raw || [];
    if (!exclude?.length) return all;
    const out = new Set(exclude);
    return all.filter((s) => !out.has(s) || value.includes(s));
  }, [raw, exclude, value]);
  const infoMap = useSerialProductInfo();
  const info = mode === "enter" && product ? infoMap.get(String(product)) : null;
  const kind = info?.kind || "serial";
  const dual = mode === "enter" && incoming && kind === "dual_imei";
  return (
    <div className={className}>
      <div className="mb-0.5 flex items-center gap-2 text-[10px] uppercase tracking-wide text-slate-600">
        <span className="font-black">{label}</span>
        <CountTag count={value.length} need={need} noun={dual ? "phone" : "unit"} />
        {dual && <span className="normal-case tracking-normal text-slate-500">· two IMEIs each</span>}
        {mode === "pick" && list.length > 0 && <span className="normal-case tracking-normal text-slate-500">· {list.length} to pick from</span>}
      </div>
      {mode === "pick"
        ? <PickBox value={value} onChange={onChange} options={list} seconds={pairs} loading={fetchIt && q.isLoading} error={q.error ? apiError(q.error, "Could not load the units") : ""} disabled={disabled} max={max} />
        : <EnterBox value={value} onChange={onChange} disabled={disabled} placeholder={placeholder} need={need} kind={kind} info={info} product={product} incoming={incoming} onIssues={onIssues} />}
    </div>
  );
};

/** Pick units in a modal (the till: "which unit?"). onDone(serials) with the ticked ones. */
export const SerialPickModal = ({ title, product, location, pos, cashierToken, options, seconds, initial = [], exclude, onClose, onDone, doneLabel = "Add" }) => {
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
      <SerialsBox mode="pick" value={value} onChange={setValue} options={options} seconds={seconds} product={product} location={location} pos={pos} cashierToken={cashierToken} exclude={exclude} label="Which units?" />
    </Modal>
  );
};

export default SerialsBox;

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSelector } from "react-redux";
import {
  FaArrowLeft, FaBan, FaBarcode, FaCheck, FaClipboardCheck, FaEye, FaEyeSlash, FaPlus, FaPrint, FaRedoAlt, FaSave,
} from "react-icons/fa";
import { toast } from "react-toastify";
import { selectCurrentCompany } from "../../redux/selectors";
import InventoryShell from "./InventoryShell";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import PaginationBar from "../../components/PaginationBar";
import AppSelect from "../../components/common/AppSelect";
import Modal from "../../components/common/Modal";
import { useConfirm } from "../../context/ConfirmContext";
import { useTabState } from "../../hooks/useTabState";
import { usePagedList } from "../../hooks/usePagedList";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import useDebounce from "../../hooks/useDebounce";
import { inventoryApi, inventoryPages, toPage } from "../../services/inventoryApi";
import {
  NS_PAGE_SIZE, Section, Field, Pill, Toggle, tableInputClass, cell, cellLast,
  actionBtn, actionBtnDanger, actionBtnOk, footerBtn, footerPrimary,
} from "./invUi";
import { apiError, activeBusinessId, fmtAmt, fmtQty, fmtDateShort, personName } from "./invHelpers";
import { useSerialProductIds, useInvCategories, useLocationOptions } from "./invStockPickers";
import { useInvQuickCreate } from "./invQuickCreate";
import SerialsBox from "./SerialsBox";
import { fetchAllForPrint, printInvList, printStockTakeSheet, printStockTakeVariance } from "./invPrint";
import TextArea from "../../components/common/TextArea";

// Stock take = a full physical count of one location (optionally one category). Start one and the
// system snapshots every stock-tracked product; counters enter what they find (blind if wanted);
// posting moves stock to the count — measured against on hand AT POSTING, so sales made during the
// count aren't adjusted away — and books the difference to Inventory (1300) vs Adjustments (5010).

const NS = "/inventory/stock-takes";
const STATUS = {
  counting:  { label: "Counting", tone: "amber" },
  posted:    { label: "Posted", tone: "green" },
  cancelled: { label: "Cancelled", tone: "red" },
};
const STATUS_OPTIONS = Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label }));
const defaultFilters = () => ({ search: "", status: "", location: "", from: "", to: "" });

const COLUMNS = [
  { label: "Take no", width: "11%" },
  { label: "Location" },
  { label: "Category", width: "13%" },
  { label: "Started", width: "16%" },
  { label: "Counted", align: "right", width: "10%" },
  { label: "Variance", align: "right", width: "11%" },
  { label: "Status", width: "9%" },
];

const isCounted = (v) => v !== null && v !== undefined && v !== "";
const signed = (n, fmt = fmtQty) => `${Number(n) > 0 ? "+" : ""}${fmt(n)}`;
const toneOf = (n) => (Number(n) < 0 ? "text-red-600" : Number(n) > 0 ? "text-emerald-700" : "text-slate-500");

// ── Start a take ─────────────────────────────────────────────────────────────
const NewTakeModal = ({ onClose, onSaved }) => {
  const { locationOptions } = useLocationOptions();
  const quick = useInvQuickCreate();
  const categories = useInvCategories();
  const categoryOptions = useMemo(() => categories.map((c) => ({ value: c._id, label: c.name })), [categories]);
  const [form, setForm] = useState({ location: "", category: "", uncountedZero: false, notes: "" });
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!form.location) { toast.error("Pick the location to count"); return; }
    setSaving(true);
    try {
      const take = await inventoryApi.createStockTake({
        location: form.location,
        category: form.category || undefined,
        uncountedRule: form.uncountedZero ? "zero" : "skip",
        notes: form.notes.trim(),
      });
      toast.success(`Stock take ${take.takeNumber} started: ${take.lines?.length || 0} products to count`);
      onSaved(take);
    } catch (err) {
      toast.error(apiError(err, "Could not start the stock take"));
      setSaving(false);
    }
  };

  return (
    <Modal
      title="New stock take"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          <button type="submit" form="inv-take-form" disabled={saving} className={footerPrimary}><FaClipboardCheck size={11} /> {saving ? "Starting…" : "Start count"}</button>
        </>
      }
    >
      <form id="inv-take-form" onSubmit={save} className="space-y-2">
        <Section title="What to count">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2">
            <Field label="Location" required>
              <AppSelect value={form.location} onChange={(v) => set("location", v ?? "")} options={locationOptions} placeholder="Select…" searchable size="sm"
                createLabel="Add new location" onCreate={() => quick.open("location", { onCreated: (l) => set("location", l._id) })} />
            </Field>
            <Field label="Category">
              <AppSelect value={form.category} onChange={(v) => set("category", v ?? "")} options={categoryOptions} placeholder="All categories" searchable clearable size="sm" />
            </Field>
            <Field label="Notes" className="col-span-2">
              <TextArea maxLength={1000} value={form.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Optional, e.g. year-end count" />
            </Field>
            <div className="col-span-2">
              <Toggle checked={form.uncountedZero} onChange={(v) => set("uncountedZero", v)} label="Products not counted are set to zero"
                title="Off: products nobody counted are left as they are. On: a product not counted means none were found." />
            </div>
          </div>
        </Section>
        <p className="text-[11px] text-slate-600">
          Every active stock-tracked product at the location is listed with what the system says is on hand. Selling can carry on while you count.
        </p>
      </form>
      {quick.element}
    </Modal>
  );
};

// ── Review & post ────────────────────────────────────────────────────────────
const ReviewModal = ({ take, figures, onClose, onPosted }) => {
  const [zero, setZero] = useState(take.uncountedRule === "zero");
  const [posting, setPosting] = useState(false);
  const f = zero ? figures.withZero : figures.skip;

  const post = async () => {
    if (posting) return;
    setPosting(true);
    try {
      const posted = await inventoryApi.postStockTake(take._id, { uncountedRule: zero ? "zero" : "skip" });
      toast.success(`${posted.takeNumber} posted: ${posted.adjustedCount} line(s) adjusted`);
      onPosted(posted);
    } catch (err) {
      toast.error(apiError(err, "Could not post the stock take"));
      setPosting(false);
    }
  };

  const row = (label, value, tone = "text-slate-900") => (
    <div className="flex items-center justify-between border-b border-slate-100 px-3 py-1.5 text-xs last:border-b-0">
      <span className="text-slate-600">{label}</span>
      <span className={`font-bold tabular-nums ${tone}`}>{value}</span>
    </div>
  );

  return (
    <Modal
      title={`Review & post · ${take.takeNumber}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Back to counting</button>
          <button type="button" onClick={post} disabled={posting || (!f.counted && !zero)} className={footerPrimary}><FaCheck size={10} /> {posting ? "Posting…" : "Post stock take"}</button>
        </>
      }
    >
      <div className="space-y-2">
        <Section title={`${take.location?.name || "-"}${take.category?.name ? ` · ${take.category.name}` : ""}`} bodyClass="p-0">
          {row("Products counted", `${figures.counted} of ${figures.lines}`)}
          {row("Lines changed", String(f.changed))}
          {row("Units found", signed(f.unitsUp), toneOf(f.unitsUp))}
          {row("Units missing", f.unitsDown ? `-${fmtQty(f.unitsDown)}` : "0", toneOf(-f.unitsDown))}
          {row("Value found", `KES ${fmtAmt(f.valueUp)}`, toneOf(f.valueUp))}
          {row("Value missing", `KES ${fmtAmt(f.valueDown)}`, toneOf(-f.valueDown))}
          {row("Net change", `KES ${signed(f.valueUp - f.valueDown, fmtAmt)}`, toneOf(f.valueUp - f.valueDown))}
        </Section>
        {figures.lines - figures.counted > 0 && (
          <Toggle checked={zero} onChange={setZero} label={`Set the ${figures.lines - figures.counted} product(s) not counted to zero`}
            title="Off: products nobody counted are left as they are." />
        )}
        <p className="text-[11px] text-slate-600">
          Stock moves to the counted figure, measured against what is on hand at the moment you post. The value goes to Inventory (1300) against Inventory Adjustments (5010) at the average cost. This can&apos;t be undone.
        </p>
      </div>
    </Modal>
  );
};

// ── One count line (memoised: typing in one row doesn't re-render the other thousand) ──
// serial-tracked lines: the units scanned ARE the count (a box under the row lists them)
const sameList = (a = [], b = []) => a.length === b.length && a.every((x, i) => x === b[i]);
const CountRow = memo(function CountRow({ line, value, blind, flash, onChange, onEnter, inputRef, serial, serials, onSerials }) {
  const expected = Number(line.currentQty ?? line.expectedQty ?? 0);
  const counted = isCounted(value) ? Number(value) : null;
  const diff = counted === null ? null : Math.round((counted - expected) * 1000) / 1000;
  const valueDiff = diff === null ? null : diff * Number(line.unitCost || 0);
  const moved = line.currentQty !== undefined && Number(line.currentQty) !== Number(line.expectedQty);
  const pid = String(line.product);
  return (
    <>
    <tr className={`border-t border-slate-100 ${flash ? "bg-orange-50" : counted !== null ? "bg-emerald-50/30" : ""}`}>
      <td className="truncate px-2 py-1" title={[line.productName, line.sku, line.barcode].filter(Boolean).join(" · ")}>
        <span className="font-semibold text-slate-900">{line.productName || "-"}</span>
        {line.sku && <span className="ml-1.5 text-slate-500">· {line.sku}</span>}
      </td>
      <td className="px-2 py-1 text-right tabular-nums text-slate-700" title={moved ? `${fmtQty(line.expectedQty)} when the count started; stock has moved since` : undefined}>
        {blind ? <span className="text-slate-300">•••</span> : <>{fmtQty(expected)}{moved && <span className="ml-1 text-[#F85A00]">*</span>}</>}
        <span className="ml-1 text-slate-400">{line.unitOfMeasure}</span>
      </td>
      <td className="px-2 py-0.5">
        <input
          ref={inputRef}
          type="number" min="0" step="any" inputMode="decimal"
          className={`${tableInputClass} text-right tabular-nums`}
          value={value ?? ""}
          placeholder={serial ? "Scan" : "-"}
          readOnly={serial}
          title={serial ? "The number of serials scanned below" : undefined}
          onChange={(e) => onChange(pid, e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onEnter(pid); } }}
        />
      </td>
      <td className={`px-2 py-1 text-right font-bold tabular-nums ${blind || diff === null ? "text-slate-300" : toneOf(diff)}`}>
        {blind || diff === null ? "-" : signed(diff)}
      </td>
      <td className={`px-2 py-1 text-right tabular-nums ${blind || valueDiff === null ? "text-slate-300" : toneOf(valueDiff)}`}>
        {blind || valueDiff === null ? "-" : signed(valueDiff, fmtAmt)}
      </td>
    </tr>
    {serial && (
      <tr className={flash ? "bg-orange-50" : "bg-slate-50/60"}>
        <td colSpan={5} className="px-2 pb-1.5 pt-0.5">
          <SerialsBox mode="enter" value={serials || []} onChange={(v) => onSerials(pid, v)} label="Serials on the shelf" placeholder="Scan each unit's serial / IMEI (either IMEI of a dual-SIM phone). Remove with ×." />
        </td>
      </tr>
    )}
    </>
  );
});

// figures for the header chips and the review dialog, against on hand now
const takeFigures = (lines, counts) => {
  const mk = () => ({ changed: 0, unitsUp: 0, unitsDown: 0, valueUp: 0, valueDown: 0, counted: 0 });
  const skip = mk();
  const withZero = mk();
  let counted = 0;
  for (const l of lines) {
    const expected = Number(l.currentQty ?? l.expectedQty ?? 0);
    const v = counts[String(l.product)];
    const has = isCounted(v);
    if (has) counted += 1;
    for (const [f, c] of [[skip, has ? Number(v) : null], [withZero, has ? Number(v) : 0]]) {
      if (c === null) continue;
      const d = Math.round((c - expected) * 1000) / 1000;
      if (!d) continue;
      const val = Math.abs(d) * Number(l.unitCost || 0);
      f.changed += 1;
      if (d > 0) { f.unitsUp += d; f.valueUp += val; } else { f.unitsDown -= d; f.valueDown += val; }
    }
  }
  skip.counted = counted;
  withZero.counted = counted;
  return { lines: lines.length, counted, skip, withZero };
};

// ── Count screen / variance report ───────────────────────────────────────────
const TakeView = ({ id, onBack, onChanged }) => {
  const company = useSelector(selectCurrentCompany);
  const confirm = useConfirm();
  const [take, setTake] = useState(null);
  const [loading, setLoading] = useState(true);
  const [counts, setCounts] = useState({});   // productId -> string ("" = not counted)
  const [saved, setSaved] = useState({});     // what the server holds, to send only changes
  const [extra, setExtra] = useState([]);     // products scanned that weren't on the snapshot
  const [serialCounts, setSerialCounts] = useState({}); // serial products: productId -> scanned serials
  const [savedSerials, setSavedSerials] = useState({});
  const serialIds = useSerialProductIds();
  const [blind, setBlind] = useTabState(`${NS}:blind`, false);
  const [search, setSearch] = useState("");
  const [scan, setScan] = useState("");
  const [flashId, setFlashId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const inputs = useRef(new Map());
  const debounced = useDebounce(search, 200);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const t = await inventoryApi.getStockTake(id);
      const map = Object.fromEntries((t.lines || []).map((l) => [String(l.product), isCounted(l.countedQty) ? String(l.countedQty) : ""]));
      const sm = Object.fromEntries((t.lines || []).filter((l) => Array.isArray(l.countedSerials)).map((l) => [String(l.product), l.countedSerials]));
      setTake(t);
      setCounts(map);
      setSaved(map);
      setSerialCounts(sm);
      setSavedSerials(sm);
      setExtra([]);
    } catch (err) {
      toast.error(apiError(err, "Could not load the stock take"));
    } finally {
      setLoading(false);
    }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const counting = take?.status === "counting";
  const lines = useMemo(() => [...(take?.lines || []), ...extra], [take, extra]);
  const isSerialLine = useCallback((pid) => serialIds.has(pid) || pid in savedSerials, [serialIds, savedSerials]);
  const changes = useMemo(() => {
    const out = {};
    for (const [pid, v] of Object.entries(counts)) if (!(pid in serialCounts) && (saved[pid] ?? "") !== v) out[pid] = isCounted(v) ? Number(v) : null;
    return out;
  }, [counts, saved, serialCounts]);
  const serialChanges = useMemo(() => {
    const out = {};
    for (const [pid, list] of Object.entries(serialCounts)) if (!sameList(list, savedSerials[pid])) out[pid] = list;
    return out;
  }, [serialCounts, savedSerials]);
  const dirty = Object.keys(changes).length > 0 || Object.keys(serialChanges).length > 0;
  const figures = useMemo(() => takeFigures(lines, counts), [lines, counts]);

  const visible = useMemo(() => {
    const q = debounced.trim().toLowerCase();
    if (!q) return lines;
    return lines.filter((l) => [l.productName, l.sku, l.barcode].some((s) => String(s || "").toLowerCase().includes(q)));
  }, [lines, debounced]);

  const onChange = useCallback((pid, v) => {
    if (v !== "" && !(Number(v) >= 0)) return;
    setCounts((c) => ({ ...c, [pid]: v }));
  }, []);
  const onSerials = useCallback((pid, list) => {
    setSerialCounts((m) => ({ ...m, [pid]: list }));
    setCounts((c) => ({ ...c, [pid]: String(list.length) }));
  }, []);
  const onEnter = useCallback((pid) => {
    const ids = visible.map((l) => String(l.product));
    const next = ids[ids.indexOf(pid) + 1];
    if (next) inputs.current.get(next)?.focus();
  }, [visible]);
  const refFor = useCallback((pid) => (el) => { if (el) inputs.current.set(pid, el); else inputs.current.delete(pid); }, []);
  const refs = useMemo(() => new Map(lines.map((l) => [String(l.product), refFor(String(l.product))])), [lines, refFor]);

  const jumpTo = useCallback((pid) => {
    setFlashId(pid);
    setTimeout(() => setFlashId((f) => (f === pid ? null : f)), 1200);
    requestAnimationFrame(() => {
      const el = inputs.current.get(pid);
      el?.scrollIntoView({ block: "center" });
    });
  }, []);

  // barcode / SKU box: Enter adds one to that product (a scanner sends Enter after each scan)
  const onScan = async (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const q = scan.trim();
    if (!q) return;
    const ql = q.toLowerCase();
    let line = lines.find((l) => String(l.barcode || "").toLowerCase() === ql || String(l.sku || "").toLowerCase() === ql);
    if (!line) {
      try {
        const p = await inventoryApi.lookupProduct(q).catch(async (err) => {
          // not a barcode / SKU: maybe a serial / IMEI of a serial product on this count
          const units = await inventoryApi.serialHistory(q).catch(() => null);
          const hit = (units || []).map((u) => lines.find((l) => String(l.product) === String(u.product?._id || u.product))).find(Boolean);
          if (!hit) throw err;
          return { serialHit: hit, serial: String(units[0].serial || q).toUpperCase() };
        });
        if (p.serialHit) {
          const pid = String(p.serialHit.product);
          const list = serialCounts[pid] || [];
          if (list.includes(p.serial)) toast.info(`${p.serial} is already scanned`);
          else onSerials(pid, [...list, p.serial]);
          setScan("");
          jumpTo(pid);
          return;
        }
        if (p.trackStock === false) { toast.error(`${p.name} is not stock-tracked`); return; }
        line = lines.find((l) => String(l.product) === String(p._id));
        if (!line) {
          line = { product: p._id, productName: p.name, sku: p.sku || "", barcode: p.barcode || "", unitOfMeasure: p.unitOfMeasure || "pcs", expectedQty: 0, currentQty: 0, unitCost: Number(p.costPrice) || 0 };
          setExtra((x) => [...x, line]);
          toast.info(`${p.name} wasn't on this count. Added with nothing expected.`);
        }
      } catch {
        toast.error(`No product or serial number "${q}"`);
        return;
      }
    }
    const pid = String(line.product);
    if (isSerialLine(pid)) {
      toast.info(`${line.productName}: scan each unit's serial number`);
      setScan("");
      jumpTo(pid);
      return;
    }
    setCounts((c) => ({ ...c, [pid]: String(Math.round((Number(c[pid] || 0) + 1) * 1000) / 1000) }));
    setScan("");
    jumpTo(pid);
  };

  const save = async ({ quiet = false } = {}) => {
    if (!dirty) return true;
    setSaving(true);
    try {
      await inventoryApi.saveStockTakeCounts(take._id, { counts: changes, ...(Object.keys(serialChanges).length ? { serials: serialChanges } : {}) });
      if (!quiet) toast.success("Progress saved");
      await load();
      onChanged();
      return true;
    } catch (err) {
      toast.error(apiError(err, "Could not save the counts"));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const review = async () => {
    if (dirty && !(await save({ quiet: true }))) return;
    setReviewing(true);
  };

  const cancelTake = async () => {
    if (!(await confirm({ title: "Cancel stock take", message: `Cancel ${take.takeNumber}? The counts are discarded and stock is not changed.`, confirmText: "Cancel stock take", isDangerous: true }))) return;
    try {
      await inventoryApi.cancelStockTake(take._id);
      toast.success("Stock take cancelled");
      onChanged();
      onBack();
    } catch (err) { toast.error(apiError(err, "Could not cancel the stock take")); }
  };

  const back = async () => {
    if (dirty && !(await confirm({ title: "Unsaved counts", message: "You have counts that aren't saved. Leave without saving?", confirmText: "Leave", isDangerous: true }))) return;
    onBack();
  };

  const printSheet = () => take && printStockTakeSheet({ ...take, lines }, company, { blind });
  const printVariance = () => take && printStockTakeVariance(
    { ...take, lines: lines.map((l) => ({ ...l, countedQty: counting ? (isCounted(counts[String(l.product)]) ? Number(counts[String(l.product)]) : null) : l.countedQty })) },
    company,
  );

  const s = STATUS[take?.status] || { label: take?.status || "", tone: "slate" };
  const reportLines = useMemo(() => (counting ? [] : visible), [counting, visible]);

  return (
    <>
      <ListToolbar className="mb-1">
        <ListToolbar.Button onClick={back} icon={FaArrowLeft} variant="outline">Back</ListToolbar.Button>
        <ListToolbar.Divider />
        {take && (
          <>
            <span className="shrink-0 whitespace-nowrap text-xs font-black text-slate-900">{take.takeNumber}</span>
            <span className="shrink-0 truncate text-xs text-slate-600">{take.location?.name}{take.category?.name ? ` · ${take.category.name}` : ""}</span>
            <Pill tone={s.tone}>{s.label}</Pill>
            <ListToolbar.Divider />
            <ListToolbar.Stat label="Counted" value={`${figures.counted}/${figures.lines}`} />
            {!blind && <ListToolbar.Stat label="Changed" value={counting ? figures.skip.changed : take.adjustedCount} />}
            {!blind && <ListToolbar.Stat label="Value" value={`KES ${signed(counting ? figures.skip.valueUp - figures.skip.valueDown : take.varianceValue, fmtAmt)}`}
              tone={(counting ? figures.skip.valueDown > figures.skip.valueUp : take.varianceValue < 0) ? "warn" : "neutral"} title="Value of the difference at the average cost" />}
            <ListToolbar.Divider />
          </>
        )}
        <ListToolbar.Input width="w-[150px]" placeholder="Find product…" value={search} onChange={(e) => setSearch(e.target.value)} />
        {counting && (
          <span className="relative shrink-0">
            <FaBarcode size={11} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
            <ListToolbar.Input width="w-[150px]" className="pl-6" placeholder="Scan barcode / SKU" value={scan} onChange={(e) => setScan(e.target.value)} onKeyDown={onScan} title="Scan or type a barcode / SKU and press Enter to add one" />
          </span>
        )}
        {counting && (
          <ListToolbar.Button onClick={() => setBlind((b) => !b)} icon={blind ? FaEye : FaEyeSlash} variant="outline" title="Blind count hides what the system expects, so counters aren't led by it">
            {blind ? "Show expected" : "Blind count"}
          </ListToolbar.Button>
        )}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={load} icon={FaRedoAlt} variant="outline" iconClassName={loading ? "animate-spin" : ""} disabled={dirty}>Refresh</ListToolbar.Button>
        <ListToolbar.Button onClick={counting ? printSheet : printVariance} icon={FaPrint} variant="outline" disabled={!take}>{counting ? "Count sheet" : "Print"}</ListToolbar.Button>
        {counting && <ListToolbar.Button onClick={printVariance} icon={FaPrint} variant="outline" disabled={blind}>Variance</ListToolbar.Button>}
        {counting && <ListToolbar.Button onClick={cancelTake} icon={FaBan} variant="outline">Cancel take</ListToolbar.Button>}
        {counting && (
          <>
            <ListToolbar.Divider />
            <ListToolbar.Button onClick={() => save()} icon={FaSave} variant="outline" disabled={!dirty || saving}>{saving ? "Saving…" : "Save progress"}</ListToolbar.Button>
            <ListToolbar.Button onClick={review} icon={FaCheck} disabled={saving}>Review & post</ListToolbar.Button>
          </>
        )}
      </ListToolbar>

      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <div className="min-h-0 flex-1 overflow-auto">
          {loading && !take ? (
            <p className="p-4 text-xs text-slate-500">Loading…</p>
          ) : !take ? (
            <p className="p-4 text-xs text-slate-500">Stock take not found.</p>
          ) : counting ? (
            <table className="w-full min-w-[760px] table-fixed text-xs">
              <thead className="sticky top-0 z-10 bg-slate-50 text-[10px] font-black uppercase tracking-wide text-slate-600">
                <tr>
                  <th className="px-2 py-1.5 text-left">Product</th>
                  <th className="w-[15%] px-2 py-1.5 text-right" title="On hand now, per the system">Expected</th>
                  <th className="w-[14%] px-2 py-1.5 text-right">Counted</th>
                  <th className="w-[12%] px-2 py-1.5 text-right">Difference</th>
                  <th className="w-[14%] px-2 py-1.5 text-right">Value (KES)</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((l) => {
                  const pid = String(l.product);
                  return (
                    <CountRow key={pid} line={l} value={counts[pid]} blind={blind} flash={flashId === pid}
                      onChange={onChange} onEnter={onEnter} inputRef={refs.get(pid)}
                      serial={isSerialLine(pid)} serials={serialCounts[pid]} onSerials={onSerials} />
                  );
                })}
                {!visible.length && <tr><td colSpan={5} className="p-4 text-center text-slate-500">No products match “{debounced}”.</td></tr>}
              </tbody>
            </table>
          ) : (
            <table className="w-full min-w-[760px] table-fixed text-xs">
              <thead className="sticky top-0 z-10 bg-slate-50 text-[10px] font-black uppercase tracking-wide text-slate-600">
                <tr>
                  <th className="px-2 py-1.5 text-left">Product</th>
                  <th className="w-[13%] px-2 py-1.5 text-right" title="On hand when the take was posted">Expected</th>
                  <th className="w-[13%] px-2 py-1.5 text-right">Counted</th>
                  <th className="w-[12%] px-2 py-1.5 text-right">Variance</th>
                  <th className="w-[11%] px-2 py-1.5 text-right">Avg cost</th>
                  <th className="w-[13%] px-2 py-1.5 text-right">Value (KES)</th>
                </tr>
              </thead>
              <tbody>
                {reportLines.map((l) => {
                  const v = l.variance;
                  const done = take.status === "posted";
                  return (
                    <tr key={String(l.product)} className="border-t border-slate-100">
                      <td className="truncate px-2 py-1"><span className="font-semibold text-slate-900">{l.productName || "-"}</span>{l.sku && <span className="ml-1.5 text-slate-500">· {l.sku}</span>}</td>
                      <td className="px-2 py-1 text-right tabular-nums text-slate-700">{fmtQty(done ? l.expectedAtPost : l.expectedQty)} <span className="text-slate-400">{l.unitOfMeasure}</span></td>
                      <td className="px-2 py-1 text-right tabular-nums text-slate-900">{isCounted(l.countedQty) ? fmtQty(l.countedQty) : <span className="text-slate-400">not counted</span>}</td>
                      <td className={`px-2 py-1 text-right font-bold tabular-nums ${v === null || v === undefined ? "text-slate-300" : toneOf(v)}`}>{v === null || v === undefined ? "-" : signed(v)}</td>
                      <td className="px-2 py-1 text-right tabular-nums text-slate-700">{fmtAmt(l.unitCost)}</td>
                      <td className={`px-2 py-1 text-right font-semibold tabular-nums ${l.varianceValue ? toneOf(l.varianceValue) : "text-slate-400"}`}>{l.varianceValue ? signed(l.varianceValue, fmtAmt) : "-"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        {take && (
          <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-600">
            <span className="truncate">
              Started {fmtDateShort(take.startedAt)}{personName(take.createdBy) !== "-" ? ` by ${personName(take.createdBy)}` : ""}
              {take.postedAt && ` · posted ${fmtDateShort(take.postedAt)}${personName(take.postedBy) !== "-" ? ` by ${personName(take.postedBy)}` : ""}`}
              {take.cancelledAt && ` · cancelled ${fmtDateShort(take.cancelledAt)}`}
              {take.notes && ` · ${take.notes}`}
            </span>
            {counting && <span className="shrink-0">Uncounted products: {take.uncountedRule === "zero" ? "set to zero" : "left as they are"} · <span className="text-[#F85A00]">*</span> stock moved since the start</span>}
          </div>
        )}
      </div>

      {reviewing && take && (
        <ReviewModal take={take} figures={figures} onClose={() => setReviewing(false)}
          onPosted={() => { setReviewing(false); onChanged(); load(); }} />
      )}
    </>
  );
};

// ── Page ─────────────────────────────────────────────────────────────────────
const InvStockTakes = () => {
  const company = useSelector(selectCurrentCompany);
  const business = activeBusinessId(company);
  const confirm = useConfirm();
  const { locationOptions } = useLocationOptions();

  const [filters, setFilters] = useTabState(`${NS}:filters`, defaultFilters);
  const [page, setPage] = useTabState(`${NS}:page`, 1);
  const [pageSize, setPageSize] = useTabState(`${NS}:pageSize`, NS_PAGE_SIZE);
  const [openId, setOpenId] = useTabState(`${NS}:open`, null);
  const [showNew, setShowNew] = useState(false);

  const search = useDebounce(filters.search, 350);
  const setF = useCallback((k, v) => setFilters((p) => ({ ...p, [k]: v })), [setFilters]);
  useChangeEffect(() => { setPage(1); }, [search, filters.status, filters.location, filters.from, filters.to, pageSize]);

  const params = useMemo(() => (business ? {
    business,
    search: search || undefined,
    status: filters.status || undefined,
    location: filters.location || undefined,
    from: filters.from || undefined,
    to: filters.to || undefined,
    page,
    limit: pageSize,
  } : null), [business, search, filters.status, filters.location, filters.from, filters.to, page, pageSize]);
  const fetchPage = useCallback(({ business: _b, ...p }, opts) => inventoryPages.stockTakes(p, opts).then(toPage), []);
  const onError = useCallback(() => toast.error("Could not load stock takes"), []);
  const { rows, total, pages, meta: summary, loading, reload, prefetchPage } = usePagedList(NS, params, fetchPage, { onError });

  const printSheet = useCallback(async (t) => {
    try { printStockTakeSheet(await inventoryApi.getStockTake(t._id), company); } catch (err) { toast.error(apiError(err, "Could not load the stock take")); }
  }, [company]);
  const printVariance = useCallback(async (t) => {
    try { printStockTakeVariance(await inventoryApi.getStockTake(t._id), company); } catch (err) { toast.error(apiError(err, "Could not load the stock take")); }
  }, [company]);

  const cancelOne = useCallback(async (t) => {
    if (!(await confirm({ title: "Cancel stock take", message: `Cancel ${t.takeNumber}? The counts are discarded and stock is not changed.`, confirmText: "Cancel stock take", isDangerous: true }))) return;
    try {
      await inventoryApi.cancelStockTake(t._id);
      toast.success("Stock take cancelled");
      reload();
    } catch (err) { toast.error(apiError(err, "Could not cancel the stock take")); }
  }, [confirm, reload]);

  const printList = async () => {
    const pg = await fetchAllForPrint(inventoryPages.stockTakes, params);
    if (!pg) return;
    printInvList({
      title: "Stock Takes",
      company,
      noun: ["stock take", "stock takes"],
      filters: [
        ["Location", locationOptions.find((o) => o.value === filters.location)?.label || "All locations"],
        ["Status", STATUS[filters.status]?.label || "All"],
        ["From", filters.from], ["To", filters.to], ["Search", filters.search],
      ],
      columns: [
        { label: "Take no", value: (t) => t.takeNumber },
        { label: "Location", value: (t) => t.location?.name || "-" },
        { label: "Category", value: (t) => t.category?.name || "All" },
        { label: "Started", value: (t) => fmtDateShort(t.startedAt) },
        { label: "Counted", align: "right", value: (t) => `${t.countedCount || 0}/${t.lineCount || 0}` },
        { label: "Status", value: (t) => STATUS[t.status]?.label || t.status },
        { label: "Variance (KES)", align: "right", bold: true, value: (t) => (t.status === "posted" ? fmtAmt(t.varianceValue) : "-"), sum: (t) => (t.status === "posted" ? Number(t.varianceValue || 0) : 0), format: fmtAmt },
      ],
      rows: pg.data,
    });
  };

  const renderRow = useCallback((t) => {
    const s = STATUS[t.status] || { label: t.status, tone: "slate" };
    const by = personName(t.createdBy);
    return (
      <>
        <td className={`${cell} truncate font-bold text-slate-900`}>{t.takeNumber}</td>
        <td className={`${cell} truncate normal-case`} title={t.notes || undefined}>
          <span className="font-semibold text-slate-900">{t.location?.name || "-"}</span>
          {t.notes && <span className="ml-1.5 font-normal text-slate-500">· {t.notes}</span>}
        </td>
        <td className={`${cell} truncate normal-case text-slate-700`}>{t.category?.name || "All"}</td>
        <td className={`${cell} truncate normal-case text-slate-700`} title={new Date(t.startedAt).toLocaleString("en-GB")}>
          {fmtDateShort(t.startedAt)}{by !== "-" && <span className="ml-1.5 text-slate-500">· {by}</span>}
        </td>
        <td className={`${cell} text-right tabular-nums text-slate-700`}>{t.countedCount || 0}/{t.lineCount || 0}</td>
        <td className={`${cell} text-right font-bold tabular-nums ${t.status === "posted" ? toneOf(t.varianceValue) : "text-slate-400"}`}
          title={t.status === "posted" ? `${t.adjustedCount || 0} line(s) adjusted` : undefined}>
          {t.status === "posted" ? signed(t.varianceValue, fmtAmt) : "-"}
        </td>
        <td className={cellLast}><Pill tone={s.tone}>{s.label}</Pill></td>
      </>
    );
  }, []);

  const renderActions = useCallback((t) => (
    <div className="flex items-center justify-end gap-0.5">
      {t.status === "counting"
        ? <button type="button" title="Count" onClick={() => setOpenId(t._id)} className={actionBtnOk}><FaClipboardCheck size={12} /></button>
        : <button type="button" title="View" onClick={() => setOpenId(t._id)} className={actionBtn}><FaEye size={12} /></button>}
      <button type="button" title={t.status === "posted" ? "Print variance report" : "Print count sheet"} onClick={() => (t.status === "posted" ? printVariance(t) : printSheet(t))} className={actionBtn}><FaPrint size={11} /></button>
      {t.status === "counting" && <button type="button" title="Cancel" onClick={() => cancelOne(t)} className={actionBtnDanger}><FaBan size={11} /></button>}
    </div>
  ), [setOpenId, printSheet, printVariance, cancelOne]);

  const hasFilters = Object.values(filters).some(Boolean);

  if (openId) {
    return (
      <InventoryShell>
        <TakeView id={openId} onBack={() => setOpenId(null)} onChanged={reload} />
      </InventoryShell>
    );
  }

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Stat label="Stock takes" value={total.toLocaleString()} />
        {summary && <ListToolbar.Stat label="Counting" value={summary.counting} tone={summary.counting > 0 ? "warn" : "neutral"} title="Started, not yet posted" />}
        {summary && <ListToolbar.Stat label="Posted" value={summary.posted} />}
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-[120px]" placeholder="Take no…" value={filters.search} onChange={(e) => setF("search", e.target.value)} />
        <AppSelect value={filters.location} onChange={(v) => setF("location", v ?? "")} options={locationOptions} placeholder="All locations" searchable clearable compact />
        <AppSelect value={filters.status} onChange={(v) => setF("status", v ?? "")} options={STATUS_OPTIONS} placeholder="All statuses" clearable compact />
        <ListToolbar.DateRange from={filters.from} to={filters.to} onChange={({ from, to }) => setFilters((p) => ({ ...p, from, to }))} />
        {hasFilters && <ListToolbar.Button onClick={() => setFilters(defaultFilters())} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={reload} icon={FaRedoAlt} variant="outline" iconClassName={loading ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
        <ListToolbar.Button onClick={printList} icon={FaPrint} variant="outline" disabled={!rows.length}>Print</ListToolbar.Button>
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={() => setShowNew(true)} icon={FaPlus}>New stock take</ListToolbar.Button>
      </ListToolbar>

      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={COLUMNS}
          rows={rows}
          loading={loading && rows.length === 0}
          refreshing={loading && rows.length > 0}
          tableFixed
          minWidth="900px"
          actionsWidth="108px"
          empty={hasFilters ? "No stock takes match these filters." : "No stock takes yet. Click New stock take to count a location."}
          renderRow={renderRow}
          renderActions={renderActions}
          onRowClick={(t) => setOpenId(t._id)}
        />
        <PaginationBar
          page={page}
          pages={pages}
          total={total}
          label="stock takes"
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          loading={loading}
          onPrefetch={prefetchPage}
        />
      </div>

      {showNew && <NewTakeModal onClose={() => setShowNew(false)} onSaved={(t) => { setShowNew(false); reload(); setOpenId(t._id); }} />}
    </InventoryShell>
  );
};

export default InvStockTakes;

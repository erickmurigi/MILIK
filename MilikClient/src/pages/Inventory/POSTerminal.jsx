import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTabState, getTabCache } from "../../hooks/useTabState";
import useDebounce from "../../hooks/useDebounce";
import { useNavigate } from "react-router-dom";
import { useSelector } from "react-redux";
import { selectCurrentCompany, selectCurrentUser } from "../../redux/selectors";
import { hasCompanyPermission } from "../../utils/permissions";
import { useConfirmOrNative } from "../../context/ConfirmContext";
import { toast } from "react-toastify";
import { printReceipt } from "../../utils/posReceipt";
import { printSessionReport } from "./invPrint";
import { priceLine, priceSale } from "./posPricing";
import {
  FaBarcode, FaCheck, FaMinus, FaPlus, FaSearch,
  FaTimes, FaTrash, FaCashRegister, FaPrint, FaChevronDown, FaChevronUp,
  FaPause, FaPlay, FaArrowDown, FaArrowUp, FaListAlt, FaPowerOff, FaChartBar,
  FaExpand, FaCompress, FaUndoAlt, FaSms, FaLock, FaMobileAlt,
} from "react-icons/fa";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import { inventoryApi, approvalNeeded, cashierPinExpired, closeCountProblem } from "../../services/inventoryApi";
import CashierLock from "../../components/pos/CashierLock";
import useCashierPin from "../../components/pos/useCashierPin";
import useManagerApproval from "../../components/pos/useManagerApproval";
import CreditCustomerPicker from "../../components/pos/CreditCustomerPicker";
import MpesaPromptModal from "../../components/pos/MpesaPromptModal";
import { normalizePhone, CASH_DIFF_REASONS } from "../../components/pos/posPinUtils";
import { fmtDateTime } from "../../utils/dates";
import AppSelect from "../../components/common/AppSelect";
import MilikLoader from "../../components/common/MilikLoader";
import CurrencyInput from "../../components/common/CurrencyInput";
import ReturnModal, { FindSaleModal } from "./ReturnModal";
import CashCount from "./CashCount";
import ProductImportModal from "./ProductImportModal";
import { cashCountRows, cashCountTotal } from "./cashCountMath";
import { fmtAmt, isSerialProduct, serialsText } from "./invHelpers";
import { SerialPickModal } from "./SerialsBox";
import { useInvLocationsQuery, useInvCategories, usePosSettings, usePaymentMethods } from "./invStockPickers";
import TextArea from "../../components/common/TextArea";

/* Money on the till always reads "KES 1,250.00". */
const kes = (v) => `KES ${fmtAmt(v)}`;

const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

// fallback if API hasn't loaded yet
const DEFAULT_METHODS = [
  { code: "cash",   name: "Cash",   requireRef: false, refLabel: "" },
  { code: "mpesa",  name: "M-Pesa", requireRef: true,  refLabel: "M-Pesa Code" },
  { code: "card",   name: "Card",   requireRef: false, refLabel: "Card Auth" },
  { code: "credit", name: "Credit", requireRef: false, refLabel: "" },
];

const emptyCart    = () => [];
const EMPTY = [];
const listOf = (d) => (Array.isArray(d) ? d : d?.data ?? []);

// The open shift is kept with the tab, so coming back to the till paints it at once; it is re-checked
// with the server in the background every visit.
const SESSION_KEY = "/pos/terminal:session";
const tillOf = (s) => String(s?.till?._id || s?.till || "");

/* The product buttons: one cached list per branch + category (React Query), so a tab revisit or a category
   tapped before paints at once. Fewer than GRID_LIMIT in "All" means that list is the whole till catalogue,
   and the search box then searches it right here instead of asking the server per word typed. */
const GRID_LIMIT = 150;
const gridQuery = (location, category) => ({
  queryKey: ["pos-grid", location || "", category],
  queryFn: async ({ signal }) => listOf(await inventoryApi.listProducts(
    { active: true, pos: "1", limit: GRID_LIMIT, location, ...(category !== "all" ? { category } : {}) }, { signal })),
  staleTime: 30_000,
});

// Same match as the server's product search: every word typed is found in the name, SKU, barcode, brand or description.
const searchIndexOf = (list) => list.map((p) => ({
  p, hay: [p.name, p.sku, p.barcode, p.brand, p.description].map((x) => String(x ?? "").toLowerCase()).join("\u0001"),
}));
const searchLocal = (index, term) => {
  const words = term.slice(0, 100).toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
  const out = [];
  for (const { p, hay } of index) {
    if (words.every((w) => hay.includes(w))) { out.push(p); if (out.length === 10) break; }
  }
  return out;
};

// The sale being built is also saved to sessionStorage (like parked carts) so a page refresh
// doesn't lose it. Tagged with the company so it is never restored into another company.
const LIVE_CART_KEY = "/pos/terminal:liveCart";
const readLiveCart = (companyId) => {
  try {
    const saved = JSON.parse(sessionStorage.getItem(LIVE_CART_KEY) || "null");
    return saved && companyId && saved.company === String(companyId) ? saved : null;
  } catch { return null; }
};
const emptyPayment = () => [{ method: "cash", amount: "" }];

/* This device's till: a shop PC or tablet opens straight on the till it was set up for, in the
   screen mode it was left in (kept per company in localStorage, unlike the cart which is per tab). */
const deviceKey   = (companyId) => `milik:pos:device:${companyId || "-"}`;
const readDevice  = (companyId) => { try { return JSON.parse(localStorage.getItem(deviceKey(companyId)) || "null") || {}; } catch { return {}; } };
const writeDevice = (companyId, patch) => { try { localStorage.setItem(deviceKey(companyId), JSON.stringify({ ...readDevice(companyId), ...patch })); } catch { /* storage blocked */ } };

/* Full-screen till: no sidebar or top bar — just selling. */
const PosShell = ({ full, children }) => (full
  ? <div className="fixed inset-0 z-[120] flex flex-col overflow-hidden bg-[#F4F7F5]">{children}</div>
  : <DashboardLayout lockContentScroll>{children}</DashboardLayout>);

/* Quick tender buttons: the exact amount, then the next round figures a customer is likely to hand over. */
const quickCash = (total) => {
  const t = Number(total || 0);
  if (!(t > 0)) return [];
  const up = (step) => Math.ceil(t / step) * step;
  const out = [up(50), up(100), up(500), up(1000), ...[500, 1000, 2000, 5000].filter((n) => n > t)];
  return [...new Set(out.filter((n) => n > t))].sort((a, b) => a - b).slice(0, 4);
};

/* ─── Sub-components ─────────────────────────────────────────────── */

const ProductSearchRow = React.memo(({ product, onAdd }) => (
  <button
    onClick={() => onAdd(product)}
    className="flex w-full items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 text-left transition-colors hover:bg-emerald-50"
  >
    <div>
      <div className="text-xs font-bold text-slate-800">{product.name}</div>
      <div className="text-[10px] text-slate-500">{product.sku || ""} · {product.unitOfMeasure || "Unit"}</div>
    </div>
    <div className="text-right shrink-0">
      <div className="text-xs font-extrabold text-[#0B3B2E]">{kes(product.sellingPrice)}</div>
    </div>
  </button>
));

const ProductCard = React.memo(({ product, onAdd }) => {
  const qty       = product.stockBalance ?? null; // stock at this till's branch (server field)
  const reorder   = product.reorderLevel ?? 0;
  const isLow     = product.trackStock && qty !== null && qty <= reorder && qty > 0;
  const isOut     = product.trackStock && qty !== null && qty <= 0;
  const stockColor = isOut ? "text-red-500" : isLow ? "text-amber-500" : "text-slate-400";
  return (
    <button
      type="button"
      onClick={() => onAdd(product)}
      disabled={isOut}
      className={`flex min-h-[86px] flex-col gap-1 border p-2.5 text-left transition-colors active:scale-95 ${
        isOut
          ? "border-red-200 bg-red-50 opacity-60 cursor-not-allowed"
          : "border-slate-200 bg-white hover:border-[#0B3B2E] hover:bg-[#EDF5F1]"
      }`}
    >
      <div className="text-xs font-bold leading-tight text-slate-800 line-clamp-2">{product.name}</div>
      {product.sku && <div className="font-mono text-[10px] text-slate-400">{product.sku}</div>}
      <div className="mt-auto flex items-end justify-between gap-1">
        <span className="text-sm font-extrabold tabular-nums text-[#0B3B2E]">{kes(product.sellingPrice)}</span>
        {product.trackStock && qty !== null && (
          <span className={`text-[10px] font-bold ${stockColor}`}>
            {isOut ? "Out of stock" : `${qty} ${product.unitOfMeasure || ""}`}
          </span>
        )}
      </div>
    </button>
  );
});

const CartLine = React.memo(({ line, pricesIncludeVat, onQtyChange, onRemove, onDiscountChange, onPickSerials }) => {
  const { lineTotal } = priceLine(line, { pricesIncludeVat });
  // serial-tracked: one unit per serial picked; + picks another, the box opens the picker
  const serial = Array.isArray(line.serials);
  return (
    <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-2">
      <div className="flex-1 min-w-0">
        <div className="text-xs font-bold text-slate-800 truncate">{line.productName}</div>
        {serial && (
          <button type="button" onClick={() => onPickSerials(line)} title="Change the units" className="block max-w-full truncate text-left text-[10px] font-semibold tabular-nums text-[#0B3B2E] hover:underline">
            {serialsText(line.serials) || "Pick the units"}
          </button>
        )}
        <div className="flex items-center gap-2 mt-0.5">
          <span className="text-[10px] text-slate-500">@ {kes(line.unitPrice)}</span>
          <input
            type="number" min="0" step="0.01"
            value={line.discount === 0 ? "" : line.discount}
            onChange={(e) => onDiscountChange(line._key, Number(e.target.value || 0))}
            className="w-20 border border-slate-200 px-1 py-0.5 text-[10px] outline-none focus:border-[#0B3B2E]"
            placeholder="Discount" title="Discount per unit (KES)"
          />
        </div>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        <button onClick={() => onQtyChange(line._key, line.qty - 1)} className="flex h-7 w-7 items-center justify-center border border-slate-200 hover:bg-slate-100">
          <FaMinus className="text-[9px]" />
        </button>
        <input
          type="number" min="0.001" step="0.001" value={line.qty}
          readOnly={serial}
          onClick={serial ? () => onPickSerials(line) : undefined}
          onChange={(e) => onQtyChange(line._key, Number(e.target.value))}
          className="h-7 w-12 border border-slate-200 text-center text-xs outline-none focus:border-[#0B3B2E]"
        />
        <button onClick={() => (serial ? onPickSerials(line) : onQtyChange(line._key, line.qty + 1))} className="flex h-7 w-7 items-center justify-center border border-slate-200 hover:bg-slate-100">
          <FaPlus className="text-[9px]" />
        </button>
      </div>
      <div className="w-20 text-right shrink-0">
        <div className="text-xs font-extrabold tabular-nums text-slate-900">{kes(lineTotal)}</div>
      </div>
      <button onClick={() => onRemove(line._key)} title="Remove" className="flex h-7 w-6 shrink-0 items-center justify-center text-red-400 hover:text-red-600">
        <FaTrash className="text-[10px]" />
      </button>
    </div>
  );
});

const ProductGrid = React.memo(({ products, onAdd }) => (
  <div className="grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-2">
    {products.map((p) => <ProductCard key={p._id} product={p} onAdd={onAdd} />)}
  </div>
));

/* The scan / search box. It owns what is typed, so a keystroke (or a scanner's burst of them) re-renders
   only this box — never the product grid or the sale. `handle.current.clear()` empties it from outside. */
const PosSearchBox = React.memo(({ inputRef, handle, catalog, location, cashierToken, onAdd, onAddSerials }) => {
  const [query, setQuery] = useState("");
  const lastKeyTimeRef = useRef(0);   // timestamp of last keydown in search box
  const isScanRef      = useRef(false); // true when chars are arriving at scanner speed
  const term = query.trim();
  const clear = useCallback(() => setQuery(""), []);
  useImperativeHandle(handle, () => ({ clear }), [clear]);

  // whole catalogue on hand: search it here (a short pause keeps a scanner's burst from flashing the list)
  const index = useMemo(() => (catalog ? searchIndexOf(catalog) : null), [catalog]);
  const quick = useDebounce(term, 80);
  const localResults = useMemo(() => (index && quick.length >= 2 ? searchLocal(index, quick) : EMPTY), [index, quick]);
  // otherwise ask the server once typing pauses; each term is cached, so going back over a word is instant
  const slow = useDebounce(term, 250);
  const remote = useQuery({
    queryKey: ["pos-search", location || "", slow],
    queryFn: async ({ signal }) => listOf(await inventoryApi.listProducts({ search: slow, active: true, pos: "1", limit: 10, location }, { signal })),
    enabled: !index && slow.length >= 2,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });
  const results = term.length < 2 ? EMPTY : index ? localResults : (slow.length >= 2 && remote.data) || EMPTY;
  const searching = !index && term.length >= 2 && remote.isFetching;

  /* Barcode scanner direct lookup — called when Enter fires after fast input */
  const lookup = useCallback(async (barcode) => {
    const q = barcode.trim();
    if (!q) return;
    setQuery("");
    isScanRef.current = false;
    // a serial / IMEI on the shelf here: adds that very unit to its product's line
    const trySerial = async () => {
      try {
        const hit = await inventoryApi.posSerials({ serial: q, location }, { cashierToken });
        if (!hit?.product) return false;
        onAddSerials(hit.product, [hit.serial], { merge: true });
        toast.success(`✓ ${hit.product.name} · ${hit.serial}`, { autoClose: 1200, position: "bottom-right" });
        return true;
      } catch { return false; }
    };
    try {
      const product = await inventoryApi.lookupProduct(q, { pos: "1" }).catch(() => null);
      if (product) {
        onAdd(product);
        if (!isSerialProduct(product)) toast.success(`✓ ${product.name}`, { autoClose: 1200, position: "bottom-right" });
      } else if (!(await trySerial())) {
        toast.error(`Barcode not found: ${q}`, { autoClose: 2500 });
        setQuery(q); // fall back to search so cashier can still find it
      }
    } catch {
      toast.error(`Barcode not found: ${q}`, { autoClose: 2500 });
    }
  }, [location, cashierToken, onAdd, onAddSerials]);

  /* onKeyDown for the search input — detects scanner vs keyboard */
  const onKeyDown = (e) => {
    const now = Date.now();
    const gap = now - lastKeyTimeRef.current;
    lastKeyTimeRef.current = now;

    if (e.key !== "Enter") {
      if (gap < 60) isScanRef.current = true;   // scanner speed
      else if (gap > 300) isScanRef.current = false; // reset on slow typing
      return;
    }

    // Enter pressed ─────────────────────────────────────────────────────────
    e.preventDefault();

    if (isScanRef.current && term) {
      // Barcode scanner path — bypass dropdown, go direct to API lookup
      lookup(query);
      return;
    }

    // Manual typing path — add the first match (searched afresh, so Enter right after a key is never a step behind)
    const first = index ? (term.length >= 2 ? searchLocal(index, term)[0] : undefined) : results[0];
    if (first) {
      onAdd(first);
      setQuery("");
    } else if (term) {
      lookup(query); // nothing matched by name: try it as a barcode or a typed serial / IMEI
    }
  };

  return (
    <div className="relative shrink-0 border-b border-slate-200 bg-white px-3 py-2">
      <div className="flex h-10 items-center gap-2 border border-slate-300 bg-white px-3 focus-within:border-[#0B3B2E]">
        <FaBarcode className="shrink-0 text-base text-slate-400" />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Scan a barcode, or type a name / SKU and press Enter"
          className="flex-1 text-sm outline-none"
          autoFocus
        />
        {searching && <span className="text-[11px] text-slate-400">Searching…</span>}
        {results.length > 0 && !searching && (
          <span className="shrink-0 border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">
            Enter ↵ adds the first
          </span>
        )}
        {query && (
          <button type="button" onClick={() => { setQuery(""); isScanRef.current = false; }} title="Clear">
            <FaTimes className="text-xs text-slate-400" />
          </button>
        )}
      </div>
      {results.length > 0 && (
        <div className="absolute left-3 right-3 top-full z-20 max-h-72 overflow-y-auto border border-slate-200 bg-white shadow-lg">
          {results.map((p) => <ProductSearchRow key={p._id} product={p} onAdd={onAdd} />)}
        </div>
      )}
    </div>
  );
});

const XReadRow = ({ label, value, neg, bold }) => (
  <div className={`flex justify-between py-0.5 text-[11px] ${bold ? "font-extrabold text-slate-900" : "text-slate-600"}`}>
    <span>{label}</span>
    <span className={neg ? "text-red-600" : bold ? "text-[#0B3B2E]" : ""}>{neg ? "−" : ""}{kes(value)}</span>
  </div>
);

/* ─── Main POS Terminal ─────────────────────────────────────────── */

const POSTerminal = () => {
  const navigate   = useNavigate();
  const queryClient = useQueryClient();
  /* Active company — used to detect company switches and reset POS state */
  const company   = useSelector(selectCurrentCompany);
  const companyId = company?._id;
  const currentUser = useSelector(selectCurrentUser);
  const myId = String(currentUser?._id || currentUser?.id || "");
  const confirm = useConfirmOrNative();
  // Moving a device to another till is a manager's call: the till decides whose drawer the cash lands in
  const canManageTills = hasCompanyPermission(currentUser, company, "inv-tills", "manage", "inventory");
  // read once per mount; only used when this tab has no remembered cart yet (e.g. after a refresh)
  const liveDraftRef = useRef(undefined);
  if (liveDraftRef.current === undefined) liveDraftRef.current = readLiveCart(companyId);
  const scanRef        = useRef(null);
  const searchBoxRef   = useRef(null); // { clear } — the search box owns what is typed

  /* Location / session state — the lookups are shared React Query caches, so a revisit paints at once */
  const { data: locationsData, isFetched: locationsLoaded } = useInvLocationsQuery();
  const locations = locationsData ?? EMPTY;
  const [selectedLocation, setSelectedLocation] = useTabState("/pos/terminal:selectedLocation", () => readDevice(companyId).location || "");
  // every till this person may use, all branches
  const { data: tillsData, isFetched: tillsFetched } = useQuery({
    queryKey: ["pos-my-tills"],
    queryFn: async () => listOf(await inventoryApi.listTills({ active: true, mine: "1" }).catch(() => [])),
    staleTime: 30_000,
  });
  const tills = tillsData ?? EMPTY;
  const tillsLoaded = tillsFetched && locationsLoaded;
  const [selectedTill,     setSelectedTill]     = useTabState("/pos/terminal:selectedTill", () => readDevice(companyId).till || "");
  const [session,          setSession]          = useTabState(SESSION_KEY, null);
  // only a till with no remembered shift waits for the server; a remembered one shows at once
  const [loadingSession,   setLoadingSession]   = useState(() => tillOf(session) !== String(selectedTill || ""));
  const [openingFloat,     setOpeningFloat]     = useState("");

  /* Product catalog state */
  const categories = useInvCategories();
  const [catFilter,     setCatFilter]     = useTabState("/pos/terminal:catFilter", "all");
  const grid = useQuery({ ...gridQuery(selectedLocation, catFilter), enabled: !!session && !!selectedLocation });
  const gridProducts = grid.data ?? EMPTY;
  const loadingGrid = grid.isLoading;
  // the "All" list, when it is the whole catalogue, lets the search box search without the server
  const { data: allGrid } = useQuery({ ...gridQuery(selectedLocation, "all"), enabled: false });
  const catalog = allGrid && allGrid.length < GRID_LIMIT ? allGrid : null;
  const [showImport,    setShowImport]    = useState(false);

  /* Cart state */
  // The sale being built survives a tab switch (cashier checks stock elsewhere, comes back to the same cart).
  const [cart,         setCart]         = useTabState("/pos/terminal:cart", () => liveDraftRef.current?.cart || emptyCart());
  // Seeded from the clock, not 0: a restored or resumed cart already holds keys from earlier visits,
  // and restarting at 0 would hand a new line the same key as an existing one.
  const keyCounterRef  = useRef(Date.now());
  const [cartDiscount, setCartDiscount] = useTabState("/pos/terminal:cartDiscount", () => liveDraftRef.current?.cartDiscount || { type: "amount", value: "" }); // bill-level discount
  const [orderRef,     setOrderRef]     = useTabState("/pos/terminal:orderRef", () => liveDraftRef.current?.orderRef || ""); // table / room / order number

  /* Parked (held) carts — persisted to sessionStorage so a refresh doesn't lose them */
  const [parkedCarts, setParkedCarts] = useState(() => {
    try {
      const raw = sessionStorage.getItem("/pos/terminal:parkedCarts");
      return raw ? JSON.parse(raw) : [];
    } catch { return []; }
  });
  const [showParked, setShowParked] = useState(false);

  /* Checkout state */
  const [customerName,    setCustomerName]    = useTabState("/pos/terminal:customerName", () => liveDraftRef.current?.customerName || "");
  const [customerPhone,   setCustomerPhone]   = useTabState("/pos/terminal:customerPhone", () => liveDraftRef.current?.customerPhone || "");
  const [customerPin,     setCustomerPin]     = useState(""); // customer's KRA PIN for eTIMS (optional)
  const [payments,        setPayments]        = useState(emptyPayment());
  const [mpesaPromptLine, setMpesaPromptLine] = useState(null); // payment line the M-Pesa prompt window fills
  const [amountTendered,  setAmountTendered]  = useState("");
  const [notes,           setNotes]           = useTabState("/pos/terminal:notes", () => liveDraftRef.current?.notes || "");
  const [showCheckout,    setShowCheckout]    = useState(false);
  const [submitting,      setSubmitting]      = useState(false);
  const [lastReceipt,     setLastReceipt]     = useState(null);
  const [showReceipt,     setShowReceipt]     = useState(false);

  /* Payment methods — loaded from API (shared cache), falls back to defaults */
  const methodRows = usePaymentMethods({ enabled: !!session });
  const availableMethods = useMemo(() => (methodRows.length
    ? methodRows.map((m) => ({ code: m.code, name: m.name, requireRef: Boolean(m.requireRef), refLabel: m.refLabel || "" }))
    : DEFAULT_METHODS), [methodRows]);

  /* Cash In / Out modal state */
  const [showCashModal,  setShowCashModal]  = useState(false);
  const [cashModalType,  setCashModalType]  = useState("cash_in");
  const [cashAmount,     setCashAmount]     = useState("");
  const [cashReason,     setCashReason]     = useState("");
  const [cashSubmitting, setCashSubmitting] = useState(false);
  const [cashAccount,    setCashAccount]    = useState("");   // other side in the books ("" = stays in cash)
  const [cashAccounts,   setCashAccounts]   = useState({});   // { cash_in: [...], cash_out: [...] }

  /* X-Read modal state */
  const [showXRead,    setShowXRead]    = useState(false);
  const [xReadData,    setXReadData]    = useState(null);
  const [loadingXRead, setLoadingXRead] = useState(false);

  /* Close-session modal state — blind note-and-coin count by default, or one typed total */
  const [showCloseModal, setShowCloseModal] = useState(false);
  const [closeFloat,     setCloseFloat]     = useState("");
  const [closeCount,     setCloseCount]     = useState({});
  const [closeByTotal,   setCloseByTotal]   = useState(false);
  const [closingSession, setClosingSession] = useState(false);
  // a count off by more than the allowed gap: "recount" (count again), then "reason" (say why + manager)
  const [closeStep,      setCloseStep]      = useState({ stage: "count" });
  const [closeReason,    setCloseReason]    = useState("");
  const [closeNote,      setCloseNote]      = useState("");
  const [closeResult,    setCloseResult]    = useState(null); // Z-read of the shift just closed

  /* Screen mode + returns + SMS receipts */
  const [fullScreen,   setFullScreen]   = useState(() => readDevice(companyId).fullScreen === true);
  const [findSaleOpen, setFindSaleOpen] = useState(false);
  const [returnSaleId, setReturnSaleId] = useState(null);
  const [smsReceiptOn, setSmsReceiptOn] = useState(() => readDevice(companyId).smsReceipt !== false);
  const [smsBusy,      setSmsBusy]      = useState(false);

  /* POS settings — whether shelf prices include VAT (shared cache; a settings save refreshes it) */
  const posSettings = usePosSettings({ enabled: Boolean(companyId), staleTime: 60_000 });

  /* Till PINs: who is selling (cashier PIN, when the company turned it on) and manager approvals.
     The built-in Milik admin has no user record, so no PIN: it skips the pad and the server stamps its
     sales "Milik Admin" (MilikApi services/posActor.js). */
  const pinsOn = Boolean(posSettings?.cashierPins) && !currentUser?.isSystemAdmin;
  const pin = useCashierPin(companyId, session?.till?._id || session?.till || selectedTill, {
    idleMinutes: posSettings?.pinIdleLockMinutes ?? 5,
    enabled: Boolean(pinsOn && session),
  });
  const { requestApproval, approvalModal } = useManagerApproval();
  /* Send a gated write; each time the server says a manager must approve something, ask for that PIN
     and send again with every approval gathered so far (one sale can need a price change AND a credit
     approval; the server spends none of them until all are there). `reason` is one text, or one per action. */
  const withApproval = useCallback(async (send, reason) => {
    const tokens = {};
    for (let round = 0; ; round += 1) {
      try {
        return await send({ cashierToken: pin.cashierToken || undefined, ...(round ? { approvalTokens: { ...tokens } } : {}) });
      } catch (err) {
        if (cashierPinExpired(err)) { pin.lock(); throw err; }
        const action = approvalNeeded(err);
        if (!action || tokens[action] || round >= 3) throw err;
        const token = await requestApproval(action, typeof reason === "object" && reason ? reason[action] : reason);
        if (!token) throw Object.assign(new Error("cancelled"), { cancelled: true });
        tokens[action] = token;
      }
    }
  }, [pin, requestApproval]);

  /* Totals — the bill discount is spread over the lines as per-unit discounts (the shape the server
     takes), then priced by posPricing.js, the same function the server uses, so the screen total is
     exactly the saved total whether shelf prices include VAT or not. */
  const pricesIncludeVat = Boolean(posSettings?.pricesIncludeVat);
  const subtotal      = round2(cart.reduce((s, l) => s + l.unitPrice * l.qty, 0));
  const totalLineDisc = round2(cart.reduce((s, l) => s + l.discount * l.qty, 0));
  const lineNet       = round2(subtotal - totalLineDisc);
  const cartDiscAmt   = Math.min(lineNet, cartDiscount.type === "percent"
    ? round2(lineNet * Math.min(100, Math.max(0, Number(cartDiscount.value || 0))) / 100)
    : round2(Math.max(0, Number(cartDiscount.value || 0))));
  const saleLines = useMemo(() => cart.map((l) => {
    let discount = l.discount;
    if (cartDiscAmt > 0 && lineNet > 0 && l.qty > 0) {
      const share = round2(cartDiscAmt * ((l.unitPrice - l.discount) * l.qty) / lineNet);
      discount = Math.min(l.unitPrice, round2(l.discount + share / l.qty));
    }
    return { product: l.productId, qty: l.qty, unitPrice: l.unitPrice, discount, vatRate: l.vatRate, ...(l.serials ? { serials: l.serials } : {}) };
  }), [cart, cartDiscAmt, lineNet]);
  const priced        = useMemo(() => priceSale(saleLines, { pricesIncludeVat }), [saleLines, pricesIncludeVat]);
  const totalVat      = priced.totalVat;
  const grandTotal    = priced.grandTotal;
  const payTotal      = round2(payments.reduce((s, p) => s + Number(p.amount || 0), 0));
  const creditAmount  = round2(payments.reduce((s, p) => s + (p.method === "credit" ? Number(p.amount || 0) : 0), 0));
  const onCredit      = payments.some((p) => p.method === "credit");
  const change        = round2(Number(amountTendered || payTotal) - grandTotal);

  /* Persist the sale being built (see LIVE_CART_KEY) */
  useEffect(() => {
    if (!companyId) return;
    try {
      const empty = !cart.length && !cartDiscount?.value && !orderRef && !customerName && !customerPhone && !notes;
      if (empty) sessionStorage.removeItem(LIVE_CART_KEY);
      else sessionStorage.setItem(LIVE_CART_KEY, JSON.stringify({
        company: String(companyId), cart, cartDiscount, orderRef, customerName, customerPhone, notes,
      }));
    } catch { /* storage blocked: the tab-switch copy still works */ }
  }, [companyId, cart, cartDiscount, orderRef, customerName, customerPhone, notes]);

  /* Persist parked carts to sessionStorage so a page refresh doesn't wipe them */
  useEffect(() => {
    try {
      sessionStorage.setItem("/pos/terminal:parkedCarts", JSON.stringify(parkedCarts));
    } catch {}
  }, [parkedCarts]);


  /* Reset ALL POS state when the active company changes (admin switching between companies).
     Skipped on mount so a tab revisit keeps its remembered location/till. */
  const companyRef = useRef(companyId);
  useEffect(() => {
    const prevCompany = companyRef.current;
    companyRef.current = companyId;
    if (!prevCompany || prevCompany === companyId) return;
    setSession(null);
    setSelectedLocation("");
    setSelectedTill("");
    setCart(emptyCart());
    setCartDiscount({ type: "amount", value: "" });
    setOrderRef("");
    setCustomerName("");
    setCustomerPhone("");
    setNotes("");
    setPayments(emptyPayment());
    setLastReceipt(null);
    setParkedCarts([]);
  }, [companyId]);

  /* This device's till. The branch follows the till — nobody picks a location. Only tills at the branches
     this person works at are offered (?mine=1); one till = picked automatically. */
  useEffect(() => {
    if (!tillsData) return;
    setSelectedTill((prev) => (tillsData.some((t) => t._id === prev) ? prev : tillsData.length === 1 ? tillsData[0]._id : ""));
  }, [tillsData]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = tills.find((x) => x._id === selectedTill);
    const loc = t ? String(t.location?._id || t.location || "") : "";
    if (loc !== selectedLocation) setSelectedLocation(loc);
  }, [tills, selectedTill]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Load active session when till changes */
  useEffect(() => {
    if (!selectedTill) { setSession(null); return; }
    let live = true;
    // the shift remembered for this till stays on screen while this re-checks it
    if (tillOf(getTabCache(SESSION_KEY)) !== String(selectedTill)) setLoadingSession(true);
    inventoryApi.getActiveSession({ till: selectedTill })
      .then((res) => { if (live) setSession(res?.data ?? res ?? null); })
      .catch(() => { if (live) setSession(null); })
      .finally(() => { if (live) setLoadingSession(false); });
    return () => { live = false; };
  }, [selectedTill]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Remember this device's till (only real choices — an empty value while lists load is not a choice) */
  useEffect(() => {
    if (companyId && selectedLocation && selectedTill) writeDevice(companyId, { location: selectedLocation, till: selectedTill });
  }, [companyId, selectedLocation, selectedTill]);

  const toggleFullScreen = () => {
    const next = !fullScreen;
    setFullScreen(next);
    writeDevice(companyId, { fullScreen: next });
    try {
      if (next && !document.fullscreenElement) document.documentElement.requestFullscreen?.()?.catch?.(() => {});
      if (!next && document.fullscreenElement) document.exitFullscreen?.()?.catch?.(() => {});
    } catch { /* browser refused — the in-page full screen still applies */ }
  };
  const changeTill = async () => {
    if (!canManageTills) {
      if (posSettings?.cashierPins) {
        const token = await requestApproval("override", "Move this device to another till");
        if (!token) return;
      } else if (!(await confirm({ title: "Change till?", message: "This device is set to this till. Only change it if a manager asked you to.", confirmText: "Change till" }))) return;
    }
    writeDevice(companyId, { till: "" }); setSelectedTill("");
  };
  // Picking a till someone else has open: selling on it puts cash in their drawer, so ask first
  const pickTill = async (t) => {
    const owner = t.openSession?.openedBy;
    const ownerId = String(owner?._id || owner || "");
    if (t.openSession && ownerId && ownerId !== myId) {
      const who = [owner?.otherNames, owner?.surname].filter(Boolean).join(" ") || owner?.name || "another cashier";
      const ok = await confirm({ title: "Till in use", message: `${t.name} is open under ${who}. Sales here go into their drawer and their count. Use it anyway?`, confirmText: "Use this till" });
      if (!ok) return;
    }
    setSelectedTill(t._id);
  };

  /* Text the receipt to the customer */
  const sendSmsReceipt = async (sale, phone) => {
    if (!sale?._id) return;
    setSmsBusy(true);
    try {
      const r = await inventoryApi.smsReceipt(sale._id, phone ? { phone } : {});
      toast.success(`Receipt texted to ${r?.phone || phone || sale.customerPhone}`, { autoClose: 1500 });
      setLastReceipt((p) => (p && p._id === sale._id ? { ...p, smsSentAt: r?.sentAt, customerPhone: p.customerPhone || r?.phone } : p));
    } catch (err) {
      toast.error(err?.response?.data?.message || "Could not text the receipt");
    } finally {
      setSmsBusy(false);
    }
  };

  /* Products are already filtered server-side by category */
  const filteredProducts = gridProducts;

  /* Cart operations */
  /* Serial-tracked products: the cashier picks which units (phones, laptops); the line's qty is the count.
     serialPick = { product, line? } while the picker is open. */
  const [serialPick, setSerialPick] = useState(null);
  const putSerials = useCallback((product, serials, { merge = false } = {}) => {
    setCart((prev) => {
      const existing = prev.find((l) => l.productId === product._id);
      if (existing) {
        const list = merge ? [...new Set([...(existing.serials || []), ...serials])] : serials;
        if (!list.length) return prev.filter((l) => l !== existing);
        return prev.map((l) => (l === existing ? { ...l, serials: list, qty: list.length } : l));
      }
      if (!serials.length) return prev;
      keyCounterRef.current += 1;
      return [...prev, {
        _key: keyCounterRef.current, productId: product._id, productName: product.name, sku: product.sku || "",
        unitPrice: product.sellingPrice, costPrice: product.costPrice || 0, vatRate: product.vatRate || 0,
        discount: 0, qty: serials.length, trackStock: true, serials,
      }];
    });
    searchBoxRef.current?.clear();
    scanRef.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const pickSerials = useCallback((line) => setSerialPick({
    product: { _id: line.productId, name: line.productName, sku: line.sku, sellingPrice: line.unitPrice, costPrice: line.costPrice, vatRate: line.vatRate },
    initial: line.serials || [],
  }), []);
  const cartRef = useRef(cart);
  useEffect(() => { cartRef.current = cart; }, [cart]);
  const addToCart = useCallback((product) => {
    if (isSerialProduct(product)) {
      const existing = cartRef.current.find((l) => l.productId === product._id);
      setSerialPick({ product, initial: existing?.serials || [] });
      return;
    }
    setCart((prev) => {
      const existing = prev.find((l) => l.productId === product._id);
      if (existing) {
        return prev.map((l) => l.productId === product._id ? { ...l, qty: round2(l.qty + 1) } : l);
      }
      keyCounterRef.current += 1;
      return [...prev, {
        _key:        keyCounterRef.current,
        productId:   product._id,
        productName: product.name,
        sku:         product.sku || "",
        unitPrice:   product.sellingPrice,
        costPrice:   product.costPrice || 0,
        vatRate:     product.vatRate || 0,
        discount:    0,
        qty:         1,
        trackStock:  product.trackStock !== false,
      }];
    });
    searchBoxRef.current?.clear();
    scanRef.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- stable: ref for key + functional setter for cart

  const updateQty = useCallback((key, qty) => {
    if (qty <= 0) setCart((c) => c.filter((l) => l._key !== key));
    // serial lines only go down here (dropping the last unit picked); up goes through the picker
    else          setCart((c) => c.map((l) => l._key === key ? (l.serials ? { ...l, serials: l.serials.slice(0, qty), qty: Math.min(qty, l.serials.length) } : { ...l, qty }) : l));
  }, []);
  const updateDiscount = useCallback((key, discount) =>
    setCart((c) => c.map((l) => l._key === key ? { ...l, discount: Math.max(0, discount) } : l))
  , []);
  const removeFromCart = useCallback((key) =>
    setCart((c) => c.filter((l) => l._key !== key))
  , []);
  const clearCart = useCallback(() => {
    setCart(emptyCart()); setPayments(emptyPayment()); setAmountTendered("");
    setCustomerName(""); setCustomerPhone(""); setCustomerPin(""); setNotes("");
    setCartDiscount({ type: "amount", value: "" }); setOrderRef("");
  }, []);

  /* Park current cart (hold) */
  const parkCart = useCallback(() => {
    if (!cart.length) return;
    const id = Date.now();
    const label = orderRef.trim() || customerName.trim() || `Hold #${parkedCarts.length + 1}`;
    setParkedCarts((prev) => [
      ...prev,
      { id, label, cart, payments, customerName, customerPhone, notes, cartDiscount, orderRef, parkedAt: new Date() },
    ]);
    clearCart();
    toast.info(`Cart parked as "${label}"`, { autoClose: 1500 });
  }, [cart, payments, customerName, customerPhone, notes, cartDiscount, orderRef, parkedCarts.length, clearCart]);

  /* Resume a parked cart */
  const resumeCart = useCallback((parked) => {
    if (cart.length) {
      const id = Date.now();
      const label = orderRef.trim() || customerName.trim() || `Hold #${parkedCarts.length + 1}`;
      setParkedCarts((prev) =>
        prev
          .filter((p) => p.id !== parked.id)
          .concat({ id, label, cart, payments, customerName, customerPhone, notes, cartDiscount, orderRef, parkedAt: new Date() })
      );
    } else {
      setParkedCarts((prev) => prev.filter((p) => p.id !== parked.id));
    }
    setCart(parked.cart);
    setPayments(parked.payments ?? emptyPayment());
    setCustomerName(parked.customerName ?? "");
    setCustomerPhone(parked.customerPhone ?? "");
    setNotes(parked.notes ?? "");
    setCartDiscount(parked.cartDiscount ?? { type: "amount", value: "" });
    setOrderRef(parked.orderRef ?? "");
    setShowParked(false);
    toast.success(`Resumed: ${parked.label}`, { autoClose: 1200 });
  }, [cart, payments, customerName, customerPhone, notes, cartDiscount, orderRef, parkedCarts.length, clearCart]);

  /* Discard a parked cart */
  const discardParked = useCallback((id) => {
    setParkedCarts((prev) => prev.filter((p) => p.id !== id));
  }, []);

  /* Global keyboard shortcuts (active when session is open) */
  useEffect(() => {
    if (!session) return;
    const handler = (e) => {
      // Don't fire if user is typing inside an input/textarea/select
      if (["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) {
        // Exception: F-keys always fire
        if (!e.key.startsWith("F")) return;
      }
      switch (e.key) {
        case "F1":
          e.preventDefault();
          scanRef.current?.focus();
          break;
        case "F2":
          e.preventDefault();
          if (cart.length && !showCheckout) {
            setPayments([{ method: "cash", amount: String(grandTotal) }]);
            setAmountTendered(String(grandTotal));
            setShowCheckout(true);
          }
          break;
        case "F3":
          e.preventDefault();
          if (cart.length && !showCheckout) {
            setPayments([{ method: "mpesa", amount: String(grandTotal) }]);
            setAmountTendered(String(grandTotal));
            setShowCheckout(true);
          }
          break;
        case "F4":
          e.preventDefault();
          if (cart.length && !showCheckout) {
            setPayments([{ method: "card", amount: String(grandTotal) }]);
            setAmountTendered(String(grandTotal));
            setShowCheckout(true);
          }
          break;
        case "F7":
          e.preventDefault();
          if (!showCheckout) setFindSaleOpen(true);
          break;
        case "F9":
          e.preventDefault();
          parkCart();
          break;
        case "F10":
          e.preventDefault();
          if (parkedCarts.length) setShowParked((v) => !v);
          break;
        case "Escape":
          setShowCheckout(false);
          setShowParked(false);
          setShowCashModal(false);
          setShowXRead(false);
          setShowCloseModal(false);
          setFindSaleOpen(false);
          scanRef.current?.focus();
          break;
        default:
          break;
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [session, cart, grandTotal, showCheckout, parkCart, parkedCarts.length]);

  /* Payment operations */
  const addPaymentLine    = () => setPayments((p) => [...p, { method: "cash", amount: "" }]);
  const removePaymentLine = (idx) => setPayments((p) => p.filter((_, i) => i !== idx));
  const setPayLine        = (idx, field, value) => setPayments((p) => p.map((l, i) => i === idx ? { ...l, [field]: value } : l));
  /* M-Pesa prompt paid: that line becomes the confirmed payment (the server reads the amount and code
     from the request); whatever is still owed goes on a cash line (M-Pesa takes whole shillings). */
  const mpesaPromptOn = Boolean(posSettings?.mpesaPromptEnabled);
  const mpesaPaid = useCallback((r) => {
    const idx = mpesaPromptLine;
    setMpesaPromptLine(null);
    if (idx == null || !r?._id) return;
    const paid = round2(Number(r.paidAmount || r.amount || 0));
    setPayments((lines) => {
      const next = lines.map((l, i) => i === idx ? { method: "mpesa", amount: String(paid), ref: r.receiptNumber || "", stkRequest: String(r._id) } : l);
      const owed = round2(grandTotal - next.reduce((s, l) => s + Number(l.amount || 0), 0));
      return owed > 0 ? [...next, { method: "cash", amount: String(owed) }] : next;
    });
    setAmountTendered("");
  }, [mpesaPromptLine, grandTotal]);
  const mpesaRemaining = mpesaPromptLine == null ? 0
    : Math.max(0, round2(grandTotal - payments.reduce((s, l, i) => s + (i === mpesaPromptLine ? 0 : Number(l.amount || 0)), 0)));

  /* Session operations */
  const handleOpenSession = async () => {
    try {
      const s = await inventoryApi.openSession({ till: selectedTill, openingFloat: Number(openingFloat || 0) });
      setSession(s?.data ?? s);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to open session");
    }
  };

  const handleCloseSession = () => {
    setCloseFloat("");
    setCloseCount({});
    setCloseByTotal(false);
    setCloseStep({ stage: "count" });
    setCloseReason("");
    setCloseNote("");
    setShowCloseModal(true);
  };

  const confirmCloseSession = async () => {
    const giving = closeStep.stage === "reason";
    if (giving && !closeReason) { toast.error("Choose why the count is off"); return; }
    if (giving && closeReason === "other" && !closeNote.trim()) { toast.error("Say what happened"); return; }
    setClosingSession(true);
    try {
      const closedId = session._id;
      await withApproval((x) => inventoryApi.closeSession(closedId, {
        ...(closeByTotal ? { closingFloat: Number(closeFloat || 0) } : { cashCount: cashCountRows(closeCount) }),
        ...(closeStep.stage !== "count" ? { recount: true } : {}),
        ...(giving ? { varianceReason: closeReason, varianceNote: closeNote.trim() } : {}),
        ...x,
      }), "Close this shift with a cash difference");
      setShowCloseModal(false);
      // now the count is in, show the shift's Z-read: counted vs expected
      inventoryApi.getXRead(closedId).then((r) => setCloseResult(r?.data ?? r)).catch(() => {});
      setSession(null);
      setCart(emptyCart());
      toast.success("Session closed");
    } catch (err) {
      if (err?.cancelled) return;
      const problem = closeCountProblem(err);
      const message = err?.response?.data?.message || "";
      if (problem === "CASH_COUNT_OFF") {
        // count again from nothing, so the first figure can't just be typed back in
        setCloseStep({ stage: "recount", message });
        setCloseCount({});
        setCloseFloat("");
      } else if (problem === "CASH_DIFF_REASON") {
        setCloseStep({ stage: "reason", message, short: err.response.data.direction !== "over" });
      } else {
        toast.error(message || "Failed to close session");
      }
    } finally {
      setClosingSession(false);
    }
  };

  /* Cash In / Out */
  const openCashModal = (type) => {
    setCashModalType(type); setCashAmount(""); setCashReason(""); setCashAccount(""); setShowCashModal(true);
    if (!cashAccounts[type]) {
      inventoryApi.listTillAccounts(type)
        .then((res) => setCashAccounts((p) => ({ ...p, [type]: Array.isArray(res) ? res : (res?.data ?? []) })))
        .catch(() => setCashAccounts((p) => ({ ...p, [type]: [] })));
    }
  };
  const openCashIn  = () => openCashModal("cash_in");
  const openCashOut = () => openCashModal("cash_out");

  const handleCashMovement = async () => {
    const amt = Number(cashAmount);
    if (!amt || amt <= 0) { toast.error("Amount must be greater than zero"); return; }
    setCashSubmitting(true);
    try {
      if (cashModalType === "cash_in") {
        await withApproval((x) => inventoryApi.cashIn(session._id, { amount: amt, reason: cashReason, account: cashAccount || undefined, ...x }));
      } else {
        await withApproval((x) => inventoryApi.cashOut(session._id, { amount: amt, reason: cashReason, account: cashAccount || undefined, ...x }), `Cash out ${kes(amt)}`);
      }
      toast.success(cashModalType === "cash_in" ? "Cash in recorded" : "Cash out recorded");
      setShowCashModal(false);
    } catch (err) {
      if (!err?.cancelled) toast.error(err?.response?.data?.message || "Failed to record movement");
    } finally {
      setCashSubmitting(false);
    }
  };

  /* X-Read */
  const handleXRead = async () => {
    setXReadData(null);
    setShowXRead(true);
    setLoadingXRead(true);
    try {
      const res = await inventoryApi.getXRead(session._id);
      setXReadData(res?.data ?? res);
    } catch {
      setXReadData(null);
    } finally {
      setLoadingXRead(false);
    }
  };

  // same shift report as Sessions → the session window (shared print kit)
  const printXRead = () => {
    if (!xReadData) return;
    const printed = printSessionReport({ ...session, ...xReadData.session }, xReadData, company);
    if (!printed) toast.error("Pop-up blocked — allow pop-ups for this site to print");
  };

  const locationName = locations.find((l) => l._id === selectedLocation)?.name || "";
  const tillName     = session?.till?.name || tills.find((t) => t._id === selectedTill)?.name || "";

  /* Checkout */
  const handleCheckout = async () => {
    if (!cart.length) return;
    if (payTotal < grandTotal) {
      toast.error(`Short by ${kes(grandTotal - payTotal)} — adjust payment amount`);
      return;
    }
    const methodOf = (code) => availableMethods.find((m) => m.code === code);
    const missingRef = payments.find((p) => !p.stkRequest && methodOf(p.method)?.requireRef && !String(p.ref || "").trim());
    if (missingRef) {
      toast.error(`Enter the ${methodOf(missingRef.method)?.refLabel || "reference"} for ${methodOf(missingRef.method)?.name || missingRef.method}`);
      return;
    }
    if (onCredit && !customerName.trim()) {
      toast.error("A credit sale needs the customer's name");
      return;
    }
    if (onCredit && !normalizePhone(customerPhone)) {
      toast.error("A credit sale needs the customer's phone number");
      return;
    }
    setSubmitting(true);
    try {
      // Cash handed over beyond the payment lines is change: add it to the cash line so the server
      // works out the change and keeps only the money actually taken.
      const outPayments = payments.map((p) => (p.stkRequest
        ? { method: "mpesa", amount: Number(p.amount || 0), stkRequest: p.stkRequest }
        : { method: p.method, amount: Number(p.amount || 0), ...(p.ref ? { ref: String(p.ref).trim() } : {}) }));
      const extraCash = round2(Number(amountTendered || 0) - payTotal);
      const cashIdx = outPayments.map((p) => p.method).lastIndexOf("cash");
      if (extraCash > 0 && cashIdx >= 0) outPayments[cashIdx].amount = round2(outPayments[cashIdx].amount + extraCash);

      const sale = await withApproval((x) => inventoryApi.createSale({
        location:       selectedLocation,
        session:        session._id,
        lines:          saleLines,
        payments:       outPayments,
        customerName,
        customerPhone,
        customerPin,
        notes:          [notes, orderRef ? `Ref: ${orderRef}` : ""].filter(Boolean).join(" | "),
        ...x,
      }), {
        override:    "Price or discount change on this sale",
        credit:      `Sell ${kes(creditAmount)} on credit to ${customerName.trim()}`,
        creditLimit: `${customerName.trim()} goes over their credit limit`,
      });
      const receipt = sale?.data ?? sale;
      setLastReceipt(receipt);
      setShowReceipt(true);
      clearCart();
      setShowCheckout(false);
      toast.success("Sale posted successfully");
      // the stock on the product cards changed: refresh the grid quietly (cards stay on screen meanwhile)
      queryClient.invalidateQueries({ queryKey: ["pos-grid"] });
      if (pinsOn && posSettings?.requirePinPerSale) pin.lock();
      if (posSettings?.autoReceiptPrint !== false) printReceipt(receipt, company, { locationName, tillName, settings: posSettings });
      if (smsReceiptOn && receipt?.customerPhone) sendSmsReceipt(receipt);
    } catch (err) {
      if (err?.cancelled) return;
      const msg = err?.response?.data?.message || "Sale failed";
      toast.error(msg);
      if (msg.toLowerCase().includes("session")) {
        setSession(null);
        setShowCheckout(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  /* ── Set up this device: which till is it? (asked once; the branch comes with the till) ── */
  if (!selectedTill || !selectedLocation) {
    const byBranch = tills.reduce((m, t) => {
      const k = t.location?.name || "Other";
      (m[k] = m[k] || []).push(t);
      return m;
    }, {});
    const bigBtn = "w-full bg-[#F85A00] py-2 text-sm font-extrabold text-white hover:bg-[#E04F00]";
    return (
      <PosShell full={fullScreen}>
        <div className="flex h-full flex-col items-center justify-center gap-4 overflow-y-auto bg-[#0B3B2E] p-6">
          <FaCashRegister className="text-6xl text-emerald-400" />
          <h1 className="text-xl font-extrabold text-white">{tills.length ? "Which till is this device?" : "Set up a till"}</h1>
          {!tillsLoaded ? (
            <MilikLoader size="md" />
          ) : locationsLoaded && !locations.length ? (
            <div className="w-full max-w-sm space-y-3 text-center">
              <p className="text-sm text-emerald-100">There's no shop location yet. Add the shop (or store) you sell from, then a till for it.</p>
              <button type="button" onClick={() => navigate("/inventory/locations")} className={bigBtn}>Add a location</button>
            </div>
          ) : !tills.length ? (
            <div className="w-full max-w-sm space-y-3 text-center">
              <p className="text-sm text-emerald-100">
                No till you can use yet. Add a till for your shop — or, if tills exist, ask a manager to add your branch to your till settings.
              </p>
              <button type="button" onClick={() => navigate("/inventory/tills")} className={bigBtn}>Add a till</button>
            </div>
          ) : (
            <div className="w-full max-w-md space-y-3">
              {Object.entries(byBranch).map(([branch, list]) => (
                <div key={branch}>
                  <p className="mb-1 text-[10px] font-black uppercase tracking-wide text-emerald-300">{branch}</p>
                  <div className="grid grid-cols-2 gap-1.5">
                    {list.map((t) => (
                      <button key={t._id} type="button" onClick={() => pickTill(t)}
                        className="border border-white/20 bg-white/10 px-3 py-2.5 text-left text-white hover:border-[#F85A00] hover:bg-white/20">
                        <span className="block text-sm font-extrabold">{t.name}</span>
                        <span className="block truncate text-[10px] text-emerald-200/80">
                          {t.openSession ? `Open · ${[t.openSession.openedBy?.otherNames, t.openSession.openedBy?.surname].filter(Boolean).join(" ") || t.openSession.openedBy?.name || t.openSession.sessionNumber}` : "Closed"}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              <p className="text-center text-[10px] text-emerald-400/70">Asked once — this device opens on the same till from now on.</p>
            </div>
          )}
        </div>
      </PosShell>
    );
  }

  if (loadingSession) {
    return (
      <PosShell full={fullScreen}>
        <div className="flex h-full items-center justify-center bg-[#0B3B2E] text-white">Loading session…</div>
      </PosShell>
    );
  }

  if (!session) {
    const tillName = tills.find((t) => t._id === selectedTill)?.name || "";
    const locName  = locations.find((l) => l._id === selectedLocation)?.name || "";
    return (
      <PosShell full={fullScreen}>
        <div className="flex h-full flex-col items-center justify-center gap-4 bg-[#0B3B2E] p-6">
          <FaCashRegister className="text-6xl text-emerald-400" />
          <h1 className="text-lg font-extrabold text-white">Open Session</h1>
          <p className="text-sm text-emerald-300">{locName} — <strong>{tillName}</strong></p>
          <div className="flex w-full max-w-xs flex-col gap-3">
            <div>
              <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-emerald-300">Opening Float (KES)</label>
              <CurrencyInput value={openingFloat} onChange={(e) => setOpeningFloat(e.target.value)} autoFocus
                inputClassName="h-9 w-full border-0 bg-white pl-11 pr-3 text-right text-sm tabular-nums outline-none" />
              <p className="mt-1 text-[10px] text-emerald-400/70">Count the cash in the drawer and enter the amount.</p>
            </div>
            <button onClick={handleOpenSession} className="bg-[#F85A00] py-2 text-sm font-extrabold text-white hover:bg-[#E04F00]">
              Open Session
            </button>
            <button onClick={changeTill} className="text-xs text-emerald-300 hover:text-white">← Change Till{!canManageTills && posSettings?.cashierPins ? " (manager)" : ""}</button>
            <button onClick={toggleFullScreen} className="text-[11px] text-emerald-400/80 hover:text-white">
              {fullScreen ? "Exit full screen" : "Use full screen on this device"}
            </button>
          </div>
        </div>
        {approvalModal}
      </PosShell>
    );
  }

  /* ── Active cashier UI ── */
  const barBtn = "flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap border border-white/15 bg-white/10 px-3 text-[11px] font-bold text-white hover:bg-white/20";
  const cartCount = cart.length;
  const noProductsAtAll = !loadingGrid && !gridProducts.length && catFilter === "all";
  return (
    <PosShell full={fullScreen}>
      <div className="flex h-full flex-col overflow-hidden bg-[#F4F7F5]">

        {/* ── Top bar: who and where, then the till actions ─────────── */}
        <div className="flex shrink-0 items-center gap-3 bg-[#0B3B2E] px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <FaCashRegister className="shrink-0 text-lg text-emerald-400" />
            <div className="min-w-0 leading-tight">
              <div className="truncate text-sm font-extrabold text-white">{locationName} · {tillName}</div>
              <div className="truncate text-[10px] font-semibold text-emerald-300">
                Shift #{session.sessionNumber}{session.openedAt ? ` · opened ${fmtDateTime(session.openedAt)}` : ""}
              </div>
            </div>
            {pin.cashier && (
              <button type="button" onClick={pin.lock} title="Lock the till — the next cashier signs in with their PIN"
                className="ml-1 flex h-8 shrink-0 items-center gap-1.5 border border-white/15 bg-white/10 px-2.5 text-[11px] font-bold text-emerald-100 hover:bg-white/20">
                <FaLock className="text-[10px]" /> {pin.cashier.name}
              </button>
            )}
          </div>
          <div className="ml-auto flex items-center gap-1.5 overflow-x-auto scrollbar-none">
            <button type="button" onClick={openCashIn} className={barBtn}><FaArrowDown className="text-[10px]" /> Cash in</button>
            <button type="button" onClick={openCashOut} className={barBtn}><FaArrowUp className="text-[10px]" /> Cash out</button>
            <button type="button" onClick={handleXRead} title="Shift totals so far, without closing" className={barBtn}><FaChartBar className="text-[10px]" /> X-Read</button>
            <button type="button" onClick={() => navigate("/pos/sales")} className={barBtn}><FaListAlt className="text-[10px]" /> Sales</button>
            <button type="button" onClick={() => setFindSaleOpen(true)} title="Take goods back and refund the customer (F7)" className={barBtn}>
              <FaUndoAlt className="text-[10px]" /> Return
            </button>
            <button type="button" onClick={toggleFullScreen} title={fullScreen ? "Exit full screen" : "Full screen — hide the menu"} className={`${barBtn} px-2.5`}>
              {fullScreen ? <FaCompress className="text-[11px]" /> : <FaExpand className="text-[11px]" />}
            </button>
            <button type="button" onClick={handleCloseSession} className="flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap bg-red-700 px-3 text-[11px] font-bold text-white hover:bg-red-600">
              <FaPowerOff className="text-[10px]" /> Close shift
            </button>
          </div>
        </div>

        {/* A shift from an earlier day that nobody closed: the day's cash is mixed in until it is counted */}
        {session.leftOpen && (
          <div className="flex shrink-0 items-center gap-2 border-b border-amber-300 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-900">
            <span className="font-bold">This shift was left open since {fmtDateTime(session.openedAt)}.</span>
            <span className="truncate">Count the drawer and close it, then open a fresh shift for today.</span>
            <button type="button" onClick={handleCloseSession} className="ml-auto shrink-0 font-bold text-amber-900 underline hover:text-amber-700">Close shift now</button>
          </div>
        )}

        <div className="flex min-h-0 flex-1 overflow-hidden">

          {/* ── Left: Product Catalog ──────────────────────────────── */}
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            {/* Search / scan */}
            <PosSearchBox inputRef={scanRef} handle={searchBoxRef} catalog={catalog} location={selectedLocation}
              cashierToken={pin.cashierToken || undefined} onAdd={addToCart} onAddSerials={putSerials} />

            {/* Last receipt strip */}
            {lastReceipt && (
              <div className="shrink-0 border-b border-emerald-200 bg-emerald-50">
                <div className="flex items-center gap-2 px-3 py-1.5">
                  <FaCheck className="shrink-0 text-[10px] text-emerald-600" />
                  <button type="button" onClick={() => setShowReceipt((v) => !v)} className="min-w-0 flex-1 truncate text-left text-xs font-bold text-emerald-800">
                    Sale done — {lastReceipt.receiptNumber} · {kes(lastReceipt.grandTotal)}
                    {Number(lastReceipt.change) > 0 && <span className="font-extrabold text-[#F85A00]"> · change {kes(lastReceipt.change)}</span>}
                  </button>
                  <button type="button" onClick={() => printReceipt(lastReceipt, company, { locationName, tillName, settings: posSettings })}
                    className="flex h-6 items-center gap-1 border border-emerald-200 bg-white px-2 text-[10px] font-bold text-slate-700 hover:bg-slate-50">
                    <FaPrint className="text-[9px]" /> Print
                  </button>
                  <button type="button"
                    onClick={() => {
                      const phone = lastReceipt.customerPhone || window.prompt("Customer's phone number");
                      if (phone) sendSmsReceipt(lastReceipt, lastReceipt.customerPhone ? undefined : phone);
                    }}
                    disabled={smsBusy}
                    className="flex h-6 items-center gap-1 border border-emerald-200 bg-white px-2 text-[10px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                    <FaSms className="text-[9px]" /> {lastReceipt.smsSentAt ? "SMS sent" : "SMS"}
                  </button>
                  <button type="button" onClick={() => setReturnSaleId(lastReceipt._id)}
                    className="flex h-6 items-center gap-1 border border-emerald-200 bg-white px-2 text-[10px] font-bold text-slate-700 hover:bg-slate-50">
                    <FaUndoAlt className="text-[9px]" /> Return
                  </button>
                  <button type="button" onClick={() => setShowReceipt((v) => !v)} title={showReceipt ? "Hide items" : "Show items"} className="px-1 text-emerald-700">
                    {showReceipt ? <FaChevronUp className="text-[10px]" /> : <FaChevronDown className="text-[10px]" />}
                  </button>
                  <button type="button" onClick={() => { setLastReceipt(null); setShowReceipt(false); }} title="Dismiss" className="px-1 text-slate-400 hover:text-slate-600">
                    <FaTimes className="text-[10px]" />
                  </button>
                </div>
                {showReceipt && (
                  <div className="border-t border-emerald-200 bg-white px-3 py-1.5 text-[11px] text-slate-600">
                    {lastReceipt.lines?.map((l, i) => (
                      <div key={i} className="flex justify-between py-0.5">
                        <span className="truncate pr-2" title={serialsText(l.serials)}>{l.productName} × {l.qty}{l.serials?.length ? <span className="ml-1 text-slate-400">· {serialsText(l.serials)}</span> : null}</span>
                        <span className="font-bold tabular-nums">{kes(l.lineTotal)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Category filter */}
            {categories.length > 0 && (
              <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-slate-200 bg-white px-3 py-1.5 scrollbar-none">
                {[{ _id: "all", name: "All" }, ...categories].map((cat) => (
                  <button
                    key={cat._id}
                    type="button"
                    onClick={() => setCatFilter(cat._id)}
                    className={`h-7 shrink-0 border px-3 text-[11px] font-bold transition-colors ${catFilter === cat._id ? "border-[#0B3B2E] bg-[#0B3B2E] text-white" : "border-slate-200 bg-white text-slate-600 hover:border-[#0B3B2E] hover:text-[#0B3B2E]"}`}
                  >
                    {cat.name}
                  </button>
                ))}
              </div>
            )}

            {/* Product grid */}
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              {loadingGrid ? (
                <div className="flex items-center justify-center py-16"><MilikLoader size="md" /></div>
              ) : noProductsAtAll ? (
                <div className="mx-auto mt-10 flex max-w-sm flex-col items-center gap-2 border border-dashed border-slate-300 bg-white px-6 py-8 text-center">
                  <FaBarcode className="text-3xl text-slate-300" />
                  <p className="text-sm font-extrabold text-slate-700">No products on the till yet</p>
                  <p className="text-xs text-slate-500">Add the items you sell, with their prices. They show here as buttons, and scanning a barcode adds them to the sale.</p>
                  <div className="mt-2 flex gap-2">
                    <button type="button" onClick={() => navigate("/inventory/products/new")} className="h-8 bg-[#F85A00] px-4 text-xs font-bold text-white hover:bg-[#E04F00]">
                      Add a product
                    </button>
                    <button type="button" onClick={() => setShowImport(true)} className="h-8 border border-slate-300 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50">
                      Import a list
                    </button>
                  </div>
                </div>
              ) : !filteredProducts.length ? (
                <div className="flex flex-col items-center justify-center gap-2 py-16 text-slate-400">
                  <p className="text-sm font-semibold">Nothing in this category</p>
                  <button type="button" onClick={() => setCatFilter("all")} className="text-xs font-bold text-[#0B3B2E] hover:underline">Show all products</button>
                </div>
              ) : (
                <ProductGrid products={filteredProducts} onAdd={addToCart} />
              )}
            </div>

            {/* Shortcut bar */}
            <div className="flex shrink-0 items-center justify-between gap-3 border-t border-slate-200 bg-white px-3 py-1.5">
              <span className="whitespace-nowrap text-[11px] text-slate-500">
                {filteredProducts.length} product{filteredProducts.length !== 1 ? "s" : ""}{catFilter !== "all" && " in this category"}
              </span>
              <span className="hidden items-center gap-3 text-[11px] text-slate-500 lg:flex">
                {[["F1", "Search"], ["F2", "Cash"], ["F3", "M-Pesa"], ["F4", "Card"], ["F7", "Return"], ["F9", "Hold"], ["Esc", "Cancel"]].map(([k, label]) => (
                  <span key={k} className="flex items-center gap-1 whitespace-nowrap">
                    <kbd className="border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700">{k}</kbd> {label}
                  </span>
                ))}
              </span>
            </div>
          </div>

          {/* ── Right: the sale ────────────────────────────────────── */}
          <div className="flex w-[400px] shrink-0 flex-col overflow-hidden border-l border-slate-200 bg-white xl:w-[440px]">
            {/* Sale header: count, held carts, customer ref */}
            <div className="shrink-0 border-b border-slate-200">
              <div className="flex h-10 items-center justify-between gap-2 px-3">
                <span className="text-sm font-extrabold text-slate-800">
                  Current sale{cartCount > 0 && <span className="ml-1.5 text-xs font-bold text-slate-400">· {cartCount} item{cartCount !== 1 ? "s" : ""}</span>}
                </span>
                {parkedCarts.length > 0 && (
                  <button type="button" onClick={() => setShowParked((v) => !v)}
                    className="flex h-7 items-center gap-1.5 border border-[#F85A00]/40 bg-[#FFF3EB] px-2.5 text-[11px] font-bold text-[#F85A00] hover:bg-[#FFE6D5]">
                    <FaPlay className="text-[9px]" /> Held sales
                    <span className="inline-flex h-4 min-w-4 items-center justify-center bg-[#F85A00] px-1 text-[10px] font-black text-white">{parkedCarts.length}</span>
                  </button>
                )}
              </div>
              <div className="flex h-8 items-center gap-2 border-t border-slate-100 bg-slate-50 px-3">
                <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide text-slate-400">For</span>
                <input
                  value={orderRef}
                  onChange={(e) => setOrderRef(e.target.value)}
                  placeholder="Table, room or order no. (optional)"
                  className="flex-1 bg-transparent text-xs text-slate-700 placeholder-slate-400 outline-none"
                />
                {orderRef && (
                  <button type="button" onClick={() => setOrderRef("")} className="shrink-0 text-slate-400 hover:text-slate-600"><FaTimes className="text-[10px]" /></button>
                )}
              </div>
            </div>

            {/* Cart items — min-h-0 prevents flex overflow pushing footer off-screen */}
            <div className="min-h-0 flex-1 overflow-y-auto">
              {!cart.length ? (
                <div className="flex h-full flex-col items-center justify-center gap-1.5 px-8 text-center">
                  <FaBarcode className="mb-1 text-4xl text-slate-200" />
                  <span className="text-sm font-bold text-slate-500">No items yet</span>
                  <span className="text-xs text-slate-400">Scan a barcode, search, or tap a product to add it.</span>
                </div>
              ) : cart.map((line) => (
                <CartLine key={line._key} line={line} pricesIncludeVat={pricesIncludeVat} onQtyChange={updateQty} onRemove={removeFromCart} onDiscountChange={updateDiscount} onPickSerials={pickSerials} />
              ))}
            </div>

            {/* Totals + Charge — shrink-0 keeps it always visible */}
            <div className="shrink-0 border-t border-slate-200 bg-white px-3 pb-3 pt-2">
              {cart.length > 0 && (
                <div className="mb-2 space-y-1">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Subtotal</span><span className="font-semibold tabular-nums">{kes(subtotal)}</span>
                  </div>
                  {totalLineDisc > 0 && (
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span>Item discounts</span>
                      <span className="font-semibold tabular-nums text-red-500">−{kes(totalLineDisc)}</span>
                    </div>
                  )}
                  <div className="flex items-center gap-1 text-xs">
                    <span className="shrink-0 text-slate-500">Discount on the bill</span>
                    <div className="flex flex-1 items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => setCartDiscount((d) => ({ ...d, type: d.type === "percent" ? "amount" : "percent", value: "" }))}
                        title="Switch between % and KES"
                        className="h-6 shrink-0 border border-slate-200 bg-slate-50 px-1.5 text-[10px] font-bold text-slate-600 hover:bg-slate-100"
                      >
                        {cartDiscount.type === "percent" ? "%" : "KES"}
                      </button>
                      <input
                        type="number" min="0" step="0.01"
                        value={cartDiscount.value}
                        onChange={(e) => setCartDiscount((d) => ({ ...d, value: e.target.value }))}
                        placeholder="0"
                        className="h-6 w-20 border border-slate-200 px-1.5 text-right text-xs outline-none focus:border-[#0B3B2E]"
                      />
                      {cartDiscAmt > 0 && <span className="shrink-0 font-semibold tabular-nums text-red-500">−{kes(cartDiscAmt)}</span>}
                    </div>
                  </div>
                  {totalVat > 0 && (
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span>{pricesIncludeVat ? "VAT (included)" : "VAT"}</span><span className="font-semibold tabular-nums">{kes(totalVat)}</span>
                    </div>
                  )}
                </div>
              )}
              <div className="mb-2 flex items-end justify-between border-t border-slate-100 pt-2">
                <span className="text-xs font-bold uppercase tracking-wide text-slate-500">Total</span>
                <span className="text-2xl font-extrabold tabular-nums text-[#0B3B2E]">{kes(grandTotal)}</span>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={parkCart} disabled={!cart.length} title="Put this sale aside and serve the next customer (F9)"
                  className="flex h-12 items-center gap-1.5 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40">
                  <FaPause className="text-[10px]" /> Hold
                </button>
                <button type="button" onClick={clearCart} disabled={!cart.length} title="Remove every item"
                  className="flex h-12 items-center gap-1.5 border border-slate-300 bg-white px-3 text-xs font-bold text-red-500 hover:bg-red-50 disabled:opacity-40">
                  <FaTrash className="text-[10px]" /> Clear
                </button>
                <button
                  type="button"
                  onClick={() => { if (cart.length) { setPayments([{ method: "cash", amount: String(grandTotal) }]); setAmountTendered(String(grandTotal)); setShowCheckout(true); } }}
                  disabled={!cart.length}
                  className="h-12 flex-1 bg-[#F85A00] text-sm font-extrabold text-white transition-colors hover:bg-[#E04F00] disabled:bg-slate-200 disabled:text-slate-400"
                >
                  {cart.length ? `Charge ${kes(grandTotal)}` : "Add items to charge"}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <ProductImportModal isOpen={showImport} onClose={() => setShowImport(false)} onImported={() => queryClient.invalidateQueries({ queryKey: ["pos-grid"] })} />
      {approvalModal}
      {session && (
        <CashierLock open={pin.locked} tillName={tillName} onUnlocked={pin.unlock} onExit={() => navigate("/inventory")} />
      )}

      {/* ── Close Session modal ────────────────────────────────────── */}
      {showCloseModal && session && (
        <div className="fixed inset-0 z-[130] flex items-start justify-center overflow-y-auto bg-slate-950/45 px-4 py-6 backdrop-blur-[2px] sm:items-center">
          <div className="w-full max-w-md border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-red-700 px-4 py-3 text-white">
              <h2 className="text-sm font-extrabold uppercase tracking-wide">Close Session — #{session.sessionNumber}</h2>
              <button type="button" onClick={() => setShowCloseModal(false)} className="p-1 text-white/80 hover:bg-white/10"><FaTimes /></button>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-xs text-slate-600">
                <strong>{tillName}</strong> · {locationName} — count every note and coin in the drawer, float included.
                {" "}The till's figure is shown after you close.
              </p>
              {closeStep.stage === "recount" && (
                <div className="border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-800">{closeStep.message}</div>
              )}
              {closeStep.stage === "reason" ? (
                <div className="space-y-2">
                  <div className="border border-red-200 bg-red-50 px-3 py-2 text-[11px] font-semibold text-red-700">{closeStep.message}</div>
                  <div className="flex items-center justify-between text-xs text-slate-700">
                    <span>Counted <strong>{kes(closeByTotal ? Number(closeFloat || 0) : cashCountTotal(closeCount))}</strong></span>
                    <button type="button" onClick={() => { setCloseStep({ stage: "recount", message: "Count the drawer again." }); setCloseCount({}); setCloseFloat(""); }} className="text-[11px] font-bold text-[#0B3B2E] hover:underline">Count again</button>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-extrabold uppercase tracking-wide text-slate-500">Why is it off? <span className="text-red-600">*</span></label>
                    <AppSelect value={closeReason} onChange={(v) => setCloseReason(v ?? "")} options={CASH_DIFF_REASONS.filter((r) => closeStep.short || !r.shortOnly)} placeholder="Choose a reason" compact />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-extrabold uppercase tracking-wide text-slate-500">What happened{closeReason === "other" && <span className="text-red-600"> *</span>}</label>
                    <TextArea minRows={2} maxLength={500} value={closeNote} onChange={(e) => setCloseNote(e.target.value)} placeholder="e.g. Paid the cleaner KES 200 from the drawer" />
                  </div>
                </div>
              ) : (
                <>
                  {closeByTotal ? (
                    <div>
                      <label className="mb-1 block text-[11px] font-extrabold uppercase tracking-wide text-slate-500">Cash counted in drawer</label>
                      <CurrencyInput value={closeFloat} onChange={(e) => setCloseFloat(e.target.value)} autoFocus />
                    </div>
                  ) : (
                    <CashCount value={closeCount} onChange={setCloseCount} />
                  )}
                  <button type="button" onClick={() => setCloseByTotal((v) => !v)} className="text-[11px] font-bold text-[#0B3B2E] hover:underline">
                    {closeByTotal ? "Count note by note instead" : "Type one total instead"}
                  </button>
                </>
              )}
              <div className="border border-red-100 bg-red-50 px-3 py-2 text-[11px] text-red-700">
                Once closed, no further sales can be posted until a new session is opened on this till.
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
              <button type="button" onClick={() => setShowCloseModal(false)} className="border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100">Cancel</button>
              <button type="button" onClick={confirmCloseSession} disabled={closingSession} className="bg-red-700 px-4 py-2 text-xs font-bold text-white hover:bg-red-800 disabled:opacity-50">
                {closingSession ? "Closing…" : closeStep.stage === "reason" ? "Close with this reason" : `${closeStep.stage === "recount" ? "Recount: close" : "Close"} with ${kes(closeByTotal ? Number(closeFloat || 0) : cashCountTotal(closeCount))}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Shift closed: counted vs expected ─────────────────────────── */}
      {closeResult && (() => {
        const sm = closeResult.summary || {};
        const v = Number(sm.cashVariance || 0);
        return (
          <div className="fixed inset-0 z-[130] flex items-start justify-center overflow-y-auto bg-slate-950/45 px-4 py-6 backdrop-blur-[2px] sm:items-center">
            <div className="w-full max-w-sm border border-slate-200 bg-white shadow-2xl">
              <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-[#0B3B2E] px-4 py-3 text-white">
                <h2 className="text-sm font-extrabold uppercase tracking-wide">Shift closed — #{closeResult.session?.sessionNumber}</h2>
                <button type="button" onClick={() => setCloseResult(null)} className="p-1 text-white/80 hover:bg-white/10"><FaTimes /></button>
              </div>
              <div className="space-y-1 p-4">
                <XReadRow label="Cash counted" value={sm.countedCash} bold />
                <XReadRow label="Till expected" value={sm.expectedCash} />
                <div className={`mt-1 flex justify-between border px-2 py-1.5 text-sm font-black ${Math.abs(v) < 0.01 ? "border-emerald-200 bg-emerald-50 text-emerald-700" : v < 0 ? "border-red-200 bg-red-50 text-red-700" : "border-amber-200 bg-amber-50 text-amber-700"}`}>
                  <span>{Math.abs(v) < 0.01 ? "Balanced" : v < 0 ? "Short" : "Over"}</span>
                  <span className="tabular-nums">{kes(Math.abs(v))}</span>
                </div>
                <div className="pt-2">
                  <XReadRow label="Takings" value={sm.totalSales} />
                  {sm.totalRefunds > 0 && <XReadRow label="(−) Refunds" value={sm.totalRefunds} neg />}
                  <div className="flex justify-between py-0.5 text-[11px] text-slate-600"><span>Sales</span><span className="font-bold text-slate-800">{sm.salesCount}</span></div>
                </div>
              </div>
              <div className="flex justify-between border-t border-slate-200 bg-slate-50 px-4 py-3">
                <button type="button" onClick={() => { if (!printSessionReport(closeResult.session, closeResult, company)) toast.error("Pop-up blocked — allow pop-ups for this site to print"); }}
                  className="flex items-center gap-1.5 border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100">
                  <FaPrint className="text-[10px]" /> Print Z-Read
                </button>
                <button type="button" onClick={() => setCloseResult(null)} className="bg-[#0B3B2E] px-4 py-2 text-xs font-bold text-white hover:bg-[#0A3127]">Done</button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── Serial-tracked product: which units? ───────── */}
      {serialPick && (
        <SerialPickModal
          title={`Which unit? · ${serialPick.product.name}`}
          product={serialPick.product._id}
          location={selectedLocation}
          pos
          cashierToken={pin.cashierToken || undefined}
          initial={serialPick.initial}
          doneLabel="Put on the sale"
          onClose={() => { setSerialPick(null); scanRef.current?.focus(); }}
          onDone={(list) => { putSerials(serialPick.product, list); setSerialPick(null); }}
        />
      )}

      {/* ── Returns: find the receipt, then take the goods back ───────── */}
      {findSaleOpen && session && (
        <FindSaleModal sessionId={session._id} onClose={() => setFindSaleOpen(false)} onPick={(id) => { setFindSaleOpen(false); setReturnSaleId(id); }} />
      )}
      {returnSaleId && session && (
        <ReturnModal
          saleId={returnSaleId}
          sessionId={session._id}
          cashierToken={pin.cashierToken}
          onClose={() => { setReturnSaleId(null); scanRef.current?.focus(); }}
          onDone={() => { setReturnSaleId(null); queryClient.invalidateQueries({ queryKey: ["pos-grid"] }); scanRef.current?.focus(); }}
        />
      )}

      {/* ── Cash In / Out modal ────────────────────────────────────── */}
      {showCashModal && (
        <div className="fixed inset-0 z-[130] flex items-start justify-center overflow-y-auto bg-slate-950/45 px-4 py-6 backdrop-blur-[2px] sm:items-center">
          <div className="w-full max-w-sm border border-slate-200 bg-white shadow-2xl">
            <div className={`flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 text-white bg-[#0B3B2E]`}>
              <h2 className="text-sm font-extrabold uppercase tracking-wide">
                {cashModalType === "cash_in" ? "Cash In" : "Cash Out"} — #{session.sessionNumber}
              </h2>
              <button type="button" onClick={() => setShowCashModal(false)} className="p-1 text-white/80 hover:bg-white/10"><FaTimes /></button>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-xs text-slate-500">{tillName} · Record cash {cashModalType === "cash_in" ? "added to" : "removed from"} the drawer outside of sales.</p>
              <div>
                <label className="mb-1 block text-[11px] font-extrabold uppercase tracking-wide text-slate-500">Amount (KES) *</label>
                <CurrencyInput value={cashAmount} onChange={(e) => setCashAmount(e.target.value)} autoFocus />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-extrabold uppercase tracking-wide text-slate-500">Reason</label>
                <input
                  value={cashReason} onChange={(e) => setCashReason(e.target.value)}
                  placeholder={cashModalType === "cash_in" ? "e.g. Petty cash top-up" : "e.g. Supplier payment, banking"}
                  className="h-7 w-full border border-slate-300 px-2.5 text-sm text-slate-800 focus:border-[#0B3B2E] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-extrabold uppercase tracking-wide text-slate-500">
                  {cashModalType === "cash_in" ? "Where the money came from" : "Where the money went"}
                </label>
                <AppSelect
                  value={cashAccount}
                  onChange={(v) => setCashAccount(v ?? "")}
                  size="sm"
                  options={[
                    { value: "", label: "Office safe / other cash — no book entry" },
                    ...(cashAccounts[cashModalType] || []).map((a) => ({ value: a._id, label: `${a.code} · ${a.name}` })),
                  ]}
                />
                <p className="mt-1 text-[10px] text-slate-500">
                  {cashModalType === "cash_in" ? "e.g. the bank account it was drawn from, or the owner's capital." : "e.g. the bank account it was banked in, or the expense it paid."}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
              <button type="button" onClick={() => setShowCashModal(false)} className="border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100">Cancel</button>
              <button
                type="button" onClick={handleCashMovement} disabled={cashSubmitting}
                className={`px-4 py-2 text-xs font-bold text-white disabled:opacity-50 bg-[#0B3B2E] hover:bg-[#0A3127]`}
              >
                {cashSubmitting ? "Saving…" : cashModalType === "cash_in" ? "Record Cash In" : "Record Cash Out"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── X-Read modal ───────────────────────────────────────────── */}
      {showXRead && (
        <div className="fixed inset-0 z-[130] flex items-start justify-center overflow-y-auto bg-slate-950/45 px-4 py-6 backdrop-blur-[2px] sm:items-center">
          <div className="w-full max-w-lg border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-[#0B3B2E] px-4 py-3 text-white">
              <h2 className="text-sm font-extrabold uppercase tracking-wide">
                X-Read — {xReadData?.session?.sessionNumber || session.sessionNumber}
              </h2>
              <button type="button" onClick={() => setShowXRead(false)} className="p-1 text-white/80 hover:bg-white/10"><FaTimes /></button>
            </div>
            {loadingXRead ? (
              <div className="flex items-center justify-center py-12 text-sm text-slate-400"><MilikLoader size="md" /></div>
            ) : xReadData ? (
              <>
                <div className="border-b border-slate-100 bg-slate-50 px-4 py-2 text-[11px] text-slate-600">
                  {xReadData.session.location?.name} · <strong>{xReadData.session.till?.name}</strong> · {xReadData.session.openedBy?.name}
                  <span className="ml-2 text-slate-400">Opened {fmtDateTime(xReadData.session.openedAt)}</span>
                </div>
                <div className="divide-y divide-slate-100 px-4 py-3 space-y-3">
                  {xReadData.summary.blind ? (
                  <div>
                    <p className="mb-2 border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-800">
                      Blind close is on: takings and the expected cash stay hidden until the drawer is counted at close. A manager can see them.
                    </p>
                    <div className="flex justify-between py-0.5 text-[11px] text-slate-600"><span>Sales</span><span className="font-bold text-slate-800">{xReadData.summary.salesCount}</span></div>
                    {xReadData.summary.refundCount > 0 && <div className="flex justify-between py-0.5 text-[11px] text-slate-600"><span>Returns</span><span className="font-bold text-slate-800">{xReadData.summary.refundCount}</span></div>}
                    {xReadData.summary.voidCount > 0 && <div className="flex justify-between py-0.5 text-[11px] text-slate-600"><span>Voids</span><span className="font-bold text-red-600">{xReadData.summary.voidCount}</span></div>}
                  </div>
                  ) : (<>
                  {/* Cash summary */}
                  <div>
                    <p className="mb-1.5 text-[10px] font-extrabold uppercase tracking-wide text-slate-400">Cash Summary</p>
                    <XReadRow label="Opening Float" value={xReadData.summary.openingFloat} />
                    <XReadRow label="Cash Sales"    value={xReadData.summary.cashSales} />
                    {xReadData.summary.totalCashIn  > 0 && <XReadRow label="(+) Cash In"  value={xReadData.summary.totalCashIn} />}
                    {xReadData.summary.cashRefunds > 0 && <XReadRow label="(−) Cash Refunds" value={xReadData.summary.cashRefunds} neg />}
                    {xReadData.summary.totalCashOut > 0 && <XReadRow label="(−) Cash Out" value={xReadData.summary.totalCashOut} neg />}
                    <div className="mt-1 border-t border-slate-200 pt-1">
                      <XReadRow label="Expected Cash" value={xReadData.summary.expectedCash} bold />
                    </div>
                  </div>
                  {/* Sales summary */}
                  <div className="pt-2">
                    <p className="mb-1.5 text-[10px] font-extrabold uppercase tracking-wide text-slate-400">Sales Summary</p>
                    {xReadData.summary.cashSales   > 0 && <XReadRow label="Cash"   value={xReadData.summary.cashSales} />}
                    {xReadData.summary.mpesaSales  > 0 && <XReadRow label="M-Pesa" value={xReadData.summary.mpesaSales} />}
                    {xReadData.summary.cardSales   > 0 && <XReadRow label="Card"   value={xReadData.summary.cardSales} />}
                    {xReadData.summary.creditSales > 0 && <XReadRow label="Credit" value={xReadData.summary.creditSales} />}
                    <div className="mt-1 border-t border-slate-200 pt-1">
                      <XReadRow label="Total Sales" value={xReadData.summary.totalSales} bold />
                    </div>
                    <div className="flex justify-between py-0.5 text-[11px] text-slate-600">
                      <span>Sales Count</span>
                      <span className="font-bold text-slate-800">{xReadData.summary.salesCount}</span>
                    </div>
                    {xReadData.summary.totalRefunds > 0 && (
                      <>
                        <XReadRow label={`(−) Refunds (${xReadData.summary.refundCount || 0})`} value={xReadData.summary.totalRefunds} neg />
                        <XReadRow label="Net Sales" value={xReadData.summary.netSales} bold />
                      </>
                    )}
                    {xReadData.summary.voidCount > 0 && (
                      <div className="flex justify-between py-0.5 text-[11px] text-slate-600">
                        <span>Voids</span>
                        <span className="font-bold text-red-600">{xReadData.summary.voidCount}</span>
                      </div>
                    )}
                  </div>
                  </>)}
                  {(xReadData.summary.byCashier || []).length > 1 && (
                    <div className="pt-2">
                      <p className="mb-1.5 text-[10px] font-extrabold uppercase tracking-wide text-slate-400">By Cashier</p>
                      {xReadData.summary.byCashier.map((c) => (
                        <div key={c.cashier || "none"} className="flex justify-between gap-2 py-0.5 text-[11px] text-slate-600">
                          <span className="truncate">{c.name} · {c.salesCount} sale(s){c.voidCount ? ` · ${c.voidCount} void(s)` : ""}</span>
                          {!xReadData.summary.blind && <span className="shrink-0 font-bold tabular-nums text-slate-800">{fmtAmt(c.totalSales)}</span>}
                        </div>
                      ))}
                    </div>
                  )}
                  {/* Movements log */}
                  {xReadData.movements?.length > 0 && (
                    <div className="pt-2">
                      <p className="mb-1.5 text-[10px] font-extrabold uppercase tracking-wide text-slate-400">Movements Log</p>
                      <table className="w-full text-[10px]">
                        <thead>
                          <tr className="text-left text-slate-400">
                            <th className="pb-1 font-bold">Type</th>
                            <th className="pb-1 font-bold text-right">Amount</th>
                            <th className="pb-1 font-bold">Reason</th>
                            <th className="pb-1 font-bold whitespace-nowrap">Time</th>
                          </tr>
                        </thead>
                        <tbody>
                          {xReadData.movements.map((m) => (
                            <tr key={m._id} className="border-t border-slate-100">
                              <td className="py-0.5 capitalize text-slate-700 font-semibold">{m.type.replace(/_/g, " ")}</td>
                              <td className={`py-0.5 text-right font-bold ${m.type === "cash_out" ? "text-red-600" : "text-emerald-700"}`}>
                                {m.type === "cash_out" ? "−" : ""}{kes(m.amount)}
                              </td>
                              <td className="py-0.5 text-slate-500">{m.reason || "—"}</td>
                              <td className="py-0.5 text-slate-400 whitespace-nowrap">{fmtDateTime(m.createdAt)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex items-center justify-center py-12 text-sm text-slate-400">Failed to load X-Read data.</div>
            )}
            <div className="flex justify-between border-t border-slate-200 bg-slate-50 px-4 py-3">
              <button
                type="button"
                onClick={printXRead}
                className="flex items-center gap-1.5 border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
              >
                <FaPrint className="text-[10px]" /> Print Report
              </button>
              <button type="button" onClick={() => setShowXRead(false)} className="border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100">Close</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Parked Carts modal ────────────────────────────────────── */}
      {showParked && (
        <div className="fixed inset-0 z-[130] flex items-start justify-center overflow-y-auto bg-slate-950/45 px-4 py-6 backdrop-blur-[2px] sm:items-center">
          <div className="w-full max-w-md border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-[#0B3B2E] px-4 py-3 text-white">
              <h2 className="text-sm font-extrabold uppercase tracking-wide">
                <FaPause className="inline mr-1.5 text-xs" />
                Parked Carts — {parkedCarts.length}
              </h2>
              <button type="button" onClick={() => setShowParked(false)} className="p-1 text-white/80 hover:bg-white/10">
                <FaTimes />
              </button>
            </div>
            <div className="divide-y divide-slate-100">
              {parkedCarts.map((p) => {
                const total = p.cart.reduce((s, l) => s + (l.unitPrice - l.discount) * l.qty, 0);
                const elapsed = Math.round((Date.now() - new Date(p.parkedAt).getTime()) / 60000);
                return (
                  <div key={p.id} className="flex items-center gap-3 px-4 py-3">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-bold text-slate-800">{p.label}</div>
                      <div className="text-[10px] text-slate-400">
                        {p.cart.length} item{p.cart.length !== 1 ? "s" : ""} · {kes(total)} · {elapsed < 1 ? "just now" : `${elapsed}m ago`}
                      </div>
                      <div className="mt-0.5 text-[10px] text-slate-500 truncate">
                        {p.cart.slice(0, 3).map((l) => l.productName).join(", ")}
                        {p.cart.length > 3 ? ` +${p.cart.length - 3} more` : ""}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => resumeCart(p)}
                        className="flex items-center gap-1 bg-[#0B3B2E] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#0A3127]"
                      >
                        <FaPlay className="text-[9px]" /> Resume
                      </button>
                      <button
                        onClick={() => discardParked(p.id)}
                        className="flex items-center gap-1 border border-red-200 px-2 py-1.5 text-[11px] font-bold text-red-500 hover:bg-red-50"
                        title="Discard this parked cart"
                      >
                        <FaTrash className="text-[9px]" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="border-t border-slate-200 bg-slate-50 px-4 py-3 text-center">
              <button
                type="button"
                onClick={() => setShowParked(false)}
                className="text-xs font-bold text-slate-500 hover:text-slate-700"
              >
                Close — keep shopping
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Checkout modal ─────────────────────────────────────────── */}
      {showCheckout && (
        <div className="fixed inset-0 z-[130] flex items-start justify-center overflow-y-auto bg-slate-950/45 px-4 py-6 backdrop-blur-[2px] sm:items-center">
          <div className="w-full max-w-sm border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 bg-[#0B3B2E] px-4 py-3">
              <span className="text-sm font-extrabold uppercase tracking-wide text-white">Checkout — {kes(grandTotal)}</span>
              <button type="button" onClick={() => setShowCheckout(false)} className="p-1 text-white/80 hover:bg-white/10"><FaTimes /></button>
            </div>
            <div className="p-4 space-y-3">
              {/* Customer + Order Ref */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-slate-500">Customer Name</label>
                  <input value={customerName} onChange={(e) => setCustomerName(e.target.value)} className="h-7 w-full border border-slate-300 px-2.5 text-xs outline-none focus:border-[#0B3B2E]" />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-slate-500">Phone{onCredit && <span className="text-red-600"> *</span>}</label>
                  <input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} inputMode="tel" className="h-7 w-full border border-slate-300 px-2.5 text-xs outline-none focus:border-[#0B3B2E]" />
                </div>
                {onCredit && <div className="col-span-2">
                  <CreditCustomerPicker
                    name={customerName}
                    phone={customerPhone}
                    creditAmount={creditAmount}
                    onPick={(n, p) => { setCustomerName(n); setCustomerPhone(p || ""); }}
                  />
                </div>}
                {posSettings?.kraETIMSEnabled && posSettings?.etimsCompany?.enabled && <div className="col-span-2">
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-slate-500">Customer KRA PIN <span className="font-normal normal-case text-slate-400">(optional, for a tax invoice)</span></label>
                  <input value={customerPin} onChange={(e) => setCustomerPin(e.target.value.toUpperCase())} maxLength={11} placeholder="A123456789B" className="h-7 w-full border border-slate-300 px-2.5 text-xs uppercase outline-none focus:border-[#0B3B2E]" />
                </div>}
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-slate-500">
                  Order / Table / Room Ref <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  value={orderRef}
                  onChange={(e) => setOrderRef(e.target.value)}
                  placeholder="e.g. Table 4, Room 12, Order #001"
                  className="h-7 w-full border border-slate-300 px-2.5 text-xs outline-none focus:border-[#0B3B2E]"
                />
              </div>

              {/* Payments */}
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Payment</label>
                  <button type="button" onClick={addPaymentLine} className="text-[10px] font-bold text-[#0B3B2E] hover:underline">+ Add Method</button>
                </div>
                {payments.map((p, idx) => p.stkRequest ? (
                  <div key={idx} className="mb-1.5 flex h-7 items-center gap-2 border border-emerald-300 bg-emerald-50 px-2.5 text-xs">
                    <FaCheck className="shrink-0 text-emerald-600" />
                    <span className="min-w-0 flex-1 truncate font-bold text-emerald-800">M-Pesa paid{p.ref ? ` · ${p.ref}` : " · confirmed"}</span>
                    <span className="shrink-0 font-extrabold tabular-nums text-emerald-800">{kes(p.amount)}</span>
                    <button onClick={() => removePaymentLine(idx)} title="Take off this sale (the payment stays under Already paid)"><FaTimes className="text-red-400 text-xs" /></button>
                  </div>
                ) : (
                  <div key={idx} className="mb-1.5 flex items-center gap-2">
                    <AppSelect value={p.method} onChange={(v) => setPayLine(idx, "method", v ?? "")} options={availableMethods.map((m) => ({ value: m.code, label: m.name }))} size="sm" />
                    <CurrencyInput className="flex-1" value={p.amount} onChange={(e) => setPayLine(idx, "amount", e.target.value)} />
                    {mpesaPromptOn && p.method === "mpesa" && (
                      <button type="button" onClick={() => setMpesaPromptLine(idx)} title="Send an M-Pesa PIN prompt to the customer's phone"
                        className="flex h-7 shrink-0 items-center gap-1 border border-[#0B3B2E] px-2 text-[11px] font-bold text-[#0B3B2E] hover:bg-emerald-50">
                        <FaMobileAlt /> Prompt
                      </button>
                    )}
                    {availableMethods.find((m) => m.code === p.method)?.requireRef && (
                      <input type="text" value={p.ref || ""} onChange={(e) => setPayLine(idx, "ref", e.target.value.toUpperCase())}
                        className="w-28 border border-slate-200 px-2 py-1.5 text-xs uppercase outline-none focus:border-[#0B3B2E]"
                        placeholder={availableMethods.find((m) => m.code === p.method)?.refLabel || "Reference"} />
                    )}
                    {payments.length > 1 && (
                      <button onClick={() => removePaymentLine(idx)}><FaTimes className="text-red-400 text-xs" /></button>
                    )}
                  </div>
                ))}
                {/* Remaining-to-allocate hint when multiple payment lines */}
                {payments.length > 1 && (() => {
                  const allocated = round2(payments.reduce((s, p) => s + Number(p.amount || 0), 0));
                  const remaining = round2(grandTotal - allocated);
                  if (remaining > 0)  return <p className="text-[10px] font-bold text-amber-600">Unallocated: {kes(remaining)}</p>;
                  if (remaining < 0)  return <p className="text-[10px] font-bold text-red-500">Over-allocated by {kes(Math.abs(remaining))}</p>;
                  return <p className="text-[10px] font-bold text-emerald-600">Fully allocated</p>;
                })()}
              </div>

              {/* Tendered & Change */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-slate-500">Amount Tendered</label>
                  <CurrencyInput value={amountTendered} onChange={(e) => setAmountTendered(e.target.value)} />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-slate-500">Change</label>
                  <div className={`flex h-7 items-center justify-end border px-2.5 text-sm font-extrabold tabular-nums ${change < 0 ? "border-red-300 text-red-600 bg-red-50" : "border-emerald-300 text-emerald-700 bg-emerald-50"}`}>
                    {kes(Math.max(0, change))}
                  </div>
                </div>
              </div>

              {/* one tap for the note the customer hands over (cash only) */}
              {payments.length === 1 && payments[0].method === "cash" && (
                <div className="flex flex-wrap gap-1">
                  {[grandTotal, ...quickCash(grandTotal)].map((n, i) => (
                    <button key={n} type="button"
                      onClick={() => { setAmountTendered(String(n)); setPayLine(0, "amount", String(grandTotal)); }}
                      className={`border px-2.5 py-1.5 text-xs font-black tabular-nums ${Number(amountTendered) === n ? "border-[#0B3B2E] bg-[#0B3B2E] text-white" : "border-slate-300 bg-white text-slate-700 hover:border-[#0B3B2E]"}`}>
                      {i === 0 ? "Exact" : n.toLocaleString("en-KE")}
                    </button>
                  ))}
                </div>
              )}

              {payTotal < grandTotal && (
                <div className="text-xs font-bold text-red-600">Short by {kes(grandTotal - payTotal)}</div>
              )}

              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-slate-500">Notes</label>
                <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} />
              </div>

              <button
                onClick={handleCheckout}
                disabled={submitting || payTotal < grandTotal}
                className="flex w-full items-center justify-center gap-2 bg-[#0B3B2E] py-3 text-sm font-extrabold text-white hover:bg-[#0A3127] disabled:opacity-50"
              >
                <FaCheck />
                {submitting ? "Processing…" : `Complete Sale — ${kes(grandTotal)}`}
              </button>
              <label className="flex items-center justify-center gap-1.5 text-[11px] text-slate-600">
                <input type="checkbox" checked={smsReceiptOn} onChange={(e) => { setSmsReceiptOn(e.target.checked); writeDevice(companyId, { smsReceipt: e.target.checked }); }} />
                <FaSms className="text-[#0B3B2E]" /> Text the receipt to the customer's phone{customerPhone ? "" : " (enter a phone above)"}
              </label>
            </div>
          </div>
        </div>
      )}
      <MpesaPromptModal
        open={mpesaPromptLine != null}
        onClose={() => setMpesaPromptLine(null)}
        onPaid={mpesaPaid}
        session={session?._id}
        location={selectedLocation}
        defaultPhone={customerPhone}
        defaultAmount={mpesaRemaining}
        cashierToken={pin.cashierToken || undefined}
        usedIds={payments.filter((p) => p.stkRequest).map((p) => p.stkRequest)}
      />
    </PosShell>
  );
};

export default POSTerminal;

// The till (point of sale) on the phone — the web's MilikClient/src/pages/Inventory/POSTerminal.jsx.
//  1. Which till is this phone? (asked once per company, remembered on the phone; the branch comes with the till)
//  2. Open the shift with the float counted in the drawer.
//  3. Cashier PIN sign-in / lock when the company turned Till PINs on; manager PIN for what needs approval.
//  4. Sell: product buttons by category, search, camera barcode scan, cart, discounts, hold / resume. Serial-tracked
//     products (phones…) ask which units: pick from the branch's shelf, or scan the unit's serial / IMEI straight away.
//  5. Checkout (cash / M-Pesa / card / credit, split, quick cash, change) → receipt (print, PDF, SMS, eTIMS).
//  6. Returns, void, cash in / out, X-read, close with a note-and-coin count.
// Pricing is utils/posPricing.ts (the server's own maths); bodies are built in utils/pos.ts.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, TextInput, Pressable, FlatList, ScrollView, ActivityIndicator, StyleSheet, useWindowDimensions,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSelector } from 'react-redux';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useKeepAwake } from 'expo-keep-awake';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { RootState } from '../../../redux/store';
import { Button, EmptyState, Notice, TextField, theme, tones, milikAlert } from '../../../components/milik';
import { posApi } from '../../../services/posApi';
import {
  DEFAULT_METHODS, addSerialToCart, addToCart, approvalNeeded, cartSerials, closeStepFromError, withTokens, isSerialPos, setCartSerials, cashMovementBody, cashierPinExpired, closeBody, deviceKey, draftKey,
  emptyDiscount, emptyPayments, holdLabel, idOf, kes, nameOfRef, personName, saleBody, saleTotals, setLineDiscount, setLineQty,
  showKraPin, checkoutProblem, tillStatus, tillVoidBody, tillsByBranch,
  type CartDiscount, type CartLine, type CloseStep, type HeldSale, type PayMethod, type PinTokens, type PosProduct, type PosSession,
  type PosSettings, type SaleDoc, type Till, type XRead,
} from '../../../utils/pos';
import { invError } from '../../../utils/inventory';
import { fmtDateTime } from '../../../utils/pmsFormat';
import { useCashierPin } from '../../../components/pos/useCashierPin';
import { useManagerApproval } from '../../../components/pos/useManagerApproval';
import CashierLock from '../../../components/pos/CashierLock';
import ScannerSheet from '../../../components/pos/ScannerSheet';
import CartSheet from '../../../components/pos/CartSheet';
import CheckoutSheet, { type CheckoutForm } from '../../../components/pos/CheckoutSheet';
import ReceiptSheet from '../../../components/pos/ReceiptSheet';
import ReturnSheet from '../../../components/pos/ReturnSheet';
import { SerialSheet } from '../../../components/milik/serialSheet';
import { CashMoveSheet, CloseShiftSheet, ShiftClosedSheet, XReadSheet } from '../../../components/pos/ShiftSheets';
import { HeldSheet, ProductCard, SearchRow, TillMenu, type MenuAction } from '../../../components/pos/TillParts';
import { printReceipt } from '../../../components/pos/receiptPrint';
import type { ReceiptCompany } from '../../../utils/posReceiptHtml';
import { refreshSettings, useSettingsOnFocus, useSettingsVersion } from '../../../utils/settingsSync';

const { color, radius, space } = theme;

type Device = { till?: string; smsReceipt?: boolean };
const readDevice = async (companyId: string): Promise<Device> => {
  try { return JSON.parse((await AsyncStorage.getItem(deviceKey(companyId))) || 'null') || {}; } catch { return {}; }
};
const writeDevice = async (companyId: string, patch: Device) => {
  try { await AsyncStorage.setItem(deviceKey(companyId), JSON.stringify({ ...(await readDevice(companyId)), ...patch })); } catch { /* storage full */ }
};

type Draft = { cart: CartLine[]; cartDiscount: CartDiscount; orderRef: string; customerName: string; customerPhone: string; notes: string; held: HeldSale[] };

/** Keeps the phone awake while the till is open (expo-keep-awake, released when this unmounts). */
function KeepAwake() { useKeepAwake('milik-till'); return null; }

export default function TillScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const company = useSelector((s: RootState) => s.auth.company) as (ReceiptCompany & { _id?: string; id?: string }) | null;
  // the built-in Milik admin has no user record, so no till PIN: the PIN pad is skipped and the server
  // stamps its sales "Milik Admin" (MilikApi services/posActor.js)
  const builtInAdmin = useSelector((s: RootState) => Boolean((s.auth.user as { isSystemAdmin?: boolean } | null)?.isSystemAdmin));
  const companyId = String(company?._id || company?.id || '');

  /* ── This phone's till ─────────────────────────────────────────────── */
  const [tills, setTills] = useState<Till[]>([]);
  const [tillsState, setTillsState] = useState<'loading' | 'ok' | 'failed'>('loading');
  const [tillId, setTillId] = useState('');
  const [smsOn, setSmsOnState] = useState(true);

  const [tillsTry, setTillsTry] = useState(0);
  useEffect(() => {
    let alive = true;
    Promise.all([posApi.listTills(), readDevice(companyId)]).then(([list, device]) => {
      if (!alive) return;
      setTills(list);
      setSmsOnState(device.smsReceipt !== false);
      setTillId((prev) => {
        const want = prev || device.till || '';
        return list.some((t) => t._id === want) ? want : list.length === 1 ? list[0]._id : '';
      });
      setTillsState('ok');
    }).catch(() => { if (alive) setTillsState('failed'); });
    return () => { alive = false; };
  }, [companyId, tillsTry]);
  const loadTills = () => { setTillsState('loading'); setTillsTry((n) => n + 1); };

  const till = tills.find((t) => t._id === tillId) || null;
  const locationId = idOf(till?.location);
  const branchName = nameOfRef(till?.location);
  useEffect(() => { if (companyId && tillId) writeDevice(companyId, { till: tillId }); }, [companyId, tillId]);
  const setSmsOn = (v: boolean) => { setSmsOnState(v); writeDevice(companyId, { smsReceipt: v }); };
  const changeTill = () => { writeDevice(companyId, { till: '' }); setTillId(''); setSession(null); loadTills(); };

  /* ── Shift ─────────────────────────────────────────────────────────── */
  const [session, setSession] = useState<PosSession | null>(null);
  const [sessionTry, setSessionTry] = useState(0);
  const sessionKey = `${tillId}|${sessionTry}`;
  const [sessionLoad, setSessionLoad] = useState<{ key: string; failed: boolean }>({ key: '', failed: false });
  const sessionState = !tillId ? 'idle' : sessionLoad.key !== sessionKey ? 'loading' : sessionLoad.failed ? 'failed' : 'ok';
  const [openingFloat, setOpeningFloat] = useState('');
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    if (!tillId) return undefined;
    let alive = true;
    posApi.activeSession(tillId)
      .then((sess) => { if (alive) { setSession(sess); setSessionLoad({ key: sessionKey, failed: false }); } })
      .catch(() => { if (alive) { setSession(null); setSessionLoad({ key: sessionKey, failed: true }); } });
    return () => { alive = false; };
  }, [tillId, sessionKey]);
  const loadSession = useCallback(() => setSessionTry((n) => n + 1), []);

  const openShift = async () => {
    if (opening) return;
    setOpening(true);
    try { setSession(await posApi.openSession(tillId, Number(openingFloat || 0))); setOpeningFloat(''); }
    catch (e) { milikAlert('Shift not opened', invError(e, 'Failed to open session')); }
    finally { setOpening(false); }
  };

  const sessionId = session?._id || '';
  const tillName = nameOfRef(session?.till) || till?.name || '';

  /* ── Settings, methods, categories (once the shift is open) ────────── */
  // Settings and payment methods are set up on the web: read again on coming back to the till or the app,
  // when the PIN lock shows and after each sale (each at most once a minute, utils/settingsSync.ts).
  const [settings, setSettings] = useState<PosSettings | null>(null);
  const [methods, setMethods] = useState<PayMethod[]>(DEFAULT_METHODS);
  const [categories, setCategories] = useState<{ _id: string; name: string }[]>([]);
  const posVer = useSettingsVersion('inventoryPos');
  const payVer = useSettingsVersion('paymentMethods');
  useSettingsOnFocus('inventoryPos', 'paymentMethods');
  useEffect(() => {
    if (!sessionId) return undefined;
    let alive = true;
    posApi.settings().then((s) => { if (alive) setSettings(s); }).catch(() => {});
    return () => { alive = false; };
  }, [sessionId, posVer]);
  useEffect(() => {
    if (!sessionId) return undefined;
    let alive = true;
    posApi.paymentMethods().then((m) => { if (alive) setMethods(m); }).catch(() => {});
    return () => { alive = false; };
  }, [sessionId, payVer]);
  useEffect(() => {
    if (!sessionId) return undefined;
    let alive = true;
    posApi.categories().then((c) => { if (alive) setCategories(c); }).catch(() => {});
    return () => { alive = false; };
  }, [sessionId]);
  const pricesIncludeVat = Boolean(settings?.pricesIncludeVat);
  const pinsOn = Boolean(settings?.cashierPins) && !builtInAdmin;

  /* ── Till PINs + manager approval ─────────────────────────────────── */
  const pin = useCashierPin(companyId, idOf(session?.till) || tillId, {
    idleMinutes: settings?.pinIdleLockMinutes ?? 5,
    enabled: Boolean(pinsOn && session),
  });
  const pinLength = Number(settings?.pinLength) === 6 ? 6 : 4;
  const { requestApproval, approvalSheet } = useManagerApproval(pinLength);
  /* Send a gated write; each time the server says a manager must approve something, ask for that PIN and
     send again with every approval gathered so far (a sale can need a price change AND a credit approval;
     the server spends none until all are there). `reason` is one text, or one per action (web withApproval). */
  const withApproval = useCallback(async <T,>(send: (t: PinTokens) => Promise<T>, reason?: string | Record<string, string>): Promise<T> => {
    const tokens: Record<string, string> = {};
    for (let round = 0; ; round += 1) {
      try {
        return await send({ cashierToken: pin.cashierToken, ...(round ? { approvalTokens: { ...tokens } } : {}) });
      } catch (err) {
        if (cashierPinExpired(err)) { pin.lock(); throw err; }
        const action = approvalNeeded(err);
        if (!action || tokens[action] || round >= 3) throw err;
        const token = await requestApproval(action, typeof reason === 'object' ? reason[action] : reason);
        if (!token) throw Object.assign(new Error('cancelled'), { cancelled: true });
        tokens[action] = token;
      }
    }
  }, [pin, requestApproval]);
  const free = !pin.locked; // nothing pops over the lock screen
  // the lock screen shows the company's current PIN length
  useEffect(() => { if (pin.locked) refreshSettings(['inventoryPos']); }, [pin.locked]);

  /* ── Products ─────────────────────────────────────────────────────── */
  const [catFilter, setCatFilter] = useState('all');
  const [gridTry, setGridTry] = useState(0);
  const gridKey = `${sessionId}|${locationId}|${catFilter}|${gridTry}`;
  // the grid, tagged with what it was asked for: while the tag is behind it is loading (and keeps the last list)
  const [grid, setGrid] = useState<{ key: string; list: PosProduct[]; failed: boolean }>({ key: '', list: [], failed: false });
  const gridState = grid.key !== gridKey ? 'loading' : grid.failed ? 'failed' : 'ok';
  const products = grid.list;
  useEffect(() => {
    if (!sessionId || !locationId) return undefined;
    let alive = true;
    const params: Record<string, unknown> = { active: true, pos: '1', limit: 150, location: locationId };
    if (catFilter !== 'all') params.category = catFilter;
    posApi.products(params)
      .then((list) => { if (alive) setGrid({ key: gridKey, list, failed: false }); })
      .catch(() => { if (alive) setGrid((g) => ({ ...g, key: gridKey, failed: true })); });
    return () => { alive = false; };
  }, [sessionId, locationId, catFilter, gridKey]);
  const loadProducts = useCallback(() => setGridTry((n) => n + 1), []);

  const [search, setSearch] = useState('');
  const [lastScan, setLastScan] = useState('');
  const term = search.trim();
  const [found, setFound] = useState<{ q: string; rows: PosProduct[] }>({ q: '', rows: [] });
  const results = term.length >= 2 && found.q === term ? found.rows : [];
  const searching = term.length >= 2 && found.q !== term;
  useEffect(() => {
    if (term.length < 2) return undefined;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      posApi.products({ search: term, active: true, pos: '1', limit: 10 }, ctrl.signal)
        .then((rows) => { if (!ctrl.signal.aborted) setFound({ q: term, rows }); })
        .catch(() => { if (!ctrl.signal.aborted) setFound({ q: term, rows: [] }); });
    }, 250);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [term]);

  /* ── The sale being built (kept on the phone per till, with held sales) ─ */
  const [cart, setCart] = useState<CartLine[]>([]);
  const [cartDiscount, setCartDiscount] = useState<CartDiscount>(emptyDiscount());
  const [held, setHeld] = useState<HeldSale[]>([]);
  const [form, setFormState] = useState<CheckoutForm>({ payments: emptyPayments(), amountTendered: '', customerName: '', customerPhone: '', customerPin: '', orderRef: '', notes: '' });
  const setForm = useCallback((patch: Partial<CheckoutForm>) => setFormState((f) => ({ ...f, ...patch })), []);
  const keyRef = useRef(0); // line keys; above any restored line's (those were made from the clock too)
  const [draftReady, setDraftReady] = useState('');
  const dKey = companyId && tillId ? draftKey(companyId, tillId) : '';

  useEffect(() => {
    if (!dKey) return undefined;
    let alive = true;
    AsyncStorage.getItem(dKey).then((raw) => {
      if (!alive) return;
      try {
        const d: Partial<Draft> | null = raw ? JSON.parse(raw) : null;
        setCart(Array.isArray(d?.cart) ? d!.cart : []);
        setCartDiscount(d?.cartDiscount || emptyDiscount());
        setHeld(Array.isArray(d?.held) ? d!.held : []);
        setFormState((f) => ({ ...f, orderRef: d?.orderRef || '', customerName: d?.customerName || '', customerPhone: d?.customerPhone || '', notes: d?.notes || '' }));
      } catch { /* a damaged draft is dropped */ }
      setDraftReady(dKey);
    }).catch(() => setDraftReady(dKey));
    return () => { alive = false; };
  }, [dKey]);
  useEffect(() => {
    if (!dKey || draftReady !== dKey) return;
    const d: Draft = { cart, cartDiscount, orderRef: form.orderRef, customerName: form.customerName, customerPhone: form.customerPhone, notes: form.notes, held };
    const empty = !cart.length && !held.length && !cartDiscount.value && !form.orderRef && !form.customerName && !form.customerPhone && !form.notes;
    (empty ? AsyncStorage.removeItem(dKey) : AsyncStorage.setItem(dKey, JSON.stringify(d))).catch(() => {});
  }, [dKey, draftReady, cart, cartDiscount, held, form.orderRef, form.customerName, form.customerPhone, form.notes]);

  const totals = useMemo(() => saleTotals(cart, cartDiscount, pricesIncludeVat), [cart, cartDiscount, pricesIncludeVat]);
  const { grandTotal } = totals;

  const [flash, setFlash] = useState<{ text: string; tone: 'success' | 'danger' } | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const say = useCallback((text: string, tone: 'success' | 'danger' = 'success') => {
    setFlash({ text, tone });
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 1800);
  }, []);
  useEffect(() => () => { if (flashTimer.current) clearTimeout(flashTimer.current); }, []);

  // which pop-up is open (declared before the handlers that close one)
  const [sheet, setSheet] = useState<'' | 'menu' | 'cart' | 'checkout' | 'receipt' | 'return' | 'held' | 'cash_in' | 'cash_out' | 'xread' | 'close' | 'scan'>('');
  // serial-tracked product: which units (by serial / IMEI) — picked from what is on the shelf at this branch
  const [serialFor, setSerialFor] = useState<PosProduct | null>(null);
  const nextKey = useCallback(() => { keyRef.current = Math.max(keyRef.current + 1, Date.now()); return keyRef.current; }, []);
  const add = useCallback((p: PosProduct) => {
    setSearch('');
    if (isSerialPos(p)) { setSerialFor(p); return; }
    const key = nextKey();
    setCart((c) => addToCart(c, p, key));
  }, [nextKey]);
  const setUnits = useCallback((p: PosProduct, list: string[]) => {
    const key = nextKey();
    setCart((c) => setCartSerials(c, p, list, key));
    setSerialFor(null);
  }, [nextKey]);
  const openUnits = useCallback((productId: string) => {
    const line = cart.find((l) => l.productId === productId);
    const p = products.find((x) => x._id === productId);
    if (line) setSerialFor(p || { _id: line.productId, name: line.productName, sku: line.sku, sellingPrice: line.unitPrice, costPrice: line.costPrice, vatRate: line.vatRate, trackStock: true, serialized: true });
  }, [cart, products]);
  const onQty = useCallback((key: number, qty: number) => setCart((c) => setLineQty(c, key, qty)), []);
  const onDisc = useCallback((key: number, d: number) => setCart((c) => setLineDiscount(c, key, d)), []);
  const onRemove = useCallback((key: number) => setCart((c) => c.filter((l) => l._key !== key)), []);
  const clearCart = useCallback(() => {
    setCart([]); setCartDiscount(emptyDiscount());
    setFormState({ payments: emptyPayments(), amountTendered: '', customerName: '', customerPhone: '', customerPin: '', orderRef: '', notes: '' });
  }, []);

  // typed search: Enter adds the first match, or looks the code up like a scanner. A code that is no product's barcode /
  // SKU may be one unit's serial / IMEI on the shelf here: that unit is added straight away.
  const lookup = useCallback(async (code: string) => {
    const q = code.trim();
    if (!q) return;
    try {
      const p = await posApi.lookup(q);
      if (p) {
        // a serial product picks its units in a sheet: the camera closes first (one pop-up at a time)
        if (isSerialPos(p)) { setSheet(''); add(p); return; }
        add(p); say(`✓ ${p.name}`); setLastScan(p.name); return;
      }
      const unit = locationId ? await posApi.serialLookup(q, locationId) : null;
      if (unit?.product?._id) {
        const known = products.find((x) => x._id === unit.product._id);
        const prod: PosProduct = { ...unit.product, ...(known || {}), trackStock: true, serialized: true };
        if (cartSerials(cart, prod._id).includes(unit.serial)) { say(`${unit.serial} is already on the sale`, 'danger'); return; }
        const key = nextKey();
        setCart((c) => addSerialToCart(c, prod, unit.serial, key));
        setSearch('');
        say(`✓ ${prod.name} · S/N ${unit.serial}`); setLastScan(`${prod.name} · ${unit.serial}`);
        return;
      }
      say(`Not found: ${q}`, 'danger'); setSearch(q);
    } catch { say(`Not found: ${q}`, 'danger'); }
  }, [add, say, locationId, products, cart, nextKey]);
  const onSearchSubmit = () => {
    if (results.length) add(results[0]);
    else lookup(search);
  };

  /* ── Sheets ───────────────────────────────────────────────────────── */
  const [lastSale, setLastSale] = useState<SaleDoc | null>(null);
  const [returnSaleId, setReturnSaleId] = useState<string | null>(null);
  const [closeResult, setCloseResult] = useState<XRead | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [smsBusy, setSmsBusy] = useState(false);
  const shut = useCallback(() => setSheet(''), []);
  const [heldNow, setHeldNow] = useState(0);

  const hold = () => {
    if (!cart.length) return;
    const label = holdLabel(form.orderRef, form.customerName, held.length);
    setHeld((h) => [...h, { id: Date.now(), label, cart, payments: form.payments, customerName: form.customerName, customerPhone: form.customerPhone, notes: form.notes, cartDiscount, orderRef: form.orderRef, parkedAt: new Date().toISOString() }]);
    clearCart(); shut(); say(`Sale held as "${label}"`);
  };
  const resume = (h: HeldSale) => {
    setHeld((list) => {
      const rest = list.filter((x) => x.id !== h.id);
      if (!cart.length) return rest;
      const label = holdLabel(form.orderRef, form.customerName, rest.length);
      return [...rest, { id: Date.now(), label, cart, payments: form.payments, customerName: form.customerName, customerPhone: form.customerPhone, notes: form.notes, cartDiscount, orderRef: form.orderRef, parkedAt: new Date().toISOString() }];
    });
    setCart(h.cart); setCartDiscount(h.cartDiscount ?? emptyDiscount());
    setFormState((f) => ({ ...f, payments: h.payments ?? emptyPayments(), customerName: h.customerName ?? '', customerPhone: h.customerPhone ?? '', notes: h.notes ?? '', orderRef: h.orderRef ?? '', amountTendered: '' }));
    shut(); say(`Resumed: ${h.label}`);
  };

  const startCheckout = () => {
    if (!cart.length) return;
    setForm({ payments: [{ method: 'cash', amount: String(grandTotal) }], amountTendered: String(grandTotal) });
    setSheet('checkout');
  };

  const sendSms = async (sale: SaleDoc, phone?: string) => {
    if (!sale?._id) return;
    setSmsBusy(true);
    try {
      const r = await posApi.smsReceipt(sale._id, phone ? { phone } : {});
      say(`Receipt texted to ${r?.phone || phone || sale.customerPhone}`);
      setLastSale((p) => (p && p._id === sale._id ? { ...p, smsSentAt: r?.sentAt, customerPhone: p.customerPhone || r?.phone } : p));
    } catch (e) {
      milikAlert('Not sent', invError(e, 'Could not text the receipt'));
    } finally { setSmsBusy(false); }
  };

  const receiptCtx = useMemo(() => ({ locationName: branchName, tillName, settings }), [branchName, tillName, settings]);

  const checkout = async () => {
    if (submitting) return;
    const problem = checkoutProblem({ cartCount: cart.length, payments: form.payments, grandTotal, customerName: form.customerName, customerPhone: form.customerPhone, methods });
    if (problem) { milikAlert('Check the payment', problem); return; }
    setSubmitting(true);
    try {
      const fields = {
        location: locationId, session: sessionId, saleLines: totals.saleLines, payments: form.payments, amountTendered: form.amountTendered,
        customerName: form.customerName, customerPhone: form.customerPhone, customerPin: showKraPin(settings) ? form.customerPin : '',
        notes: form.notes, orderRef: form.orderRef,
      };
      const creditAmt = form.payments.reduce((t, p) => t + (p.method === 'credit' ? Number(p.amount || 0) : 0), 0);
      const sale = await withApproval((t) => posApi.createSale(saleBody(fields, t)), {
        override: 'Price or discount change on this sale',
        credit: `Sell ${kes(creditAmt)} on credit to ${form.customerName.trim()}`,
        creditLimit: `${form.customerName.trim()} goes over their credit limit`,
      });
      setLastSale(sale);
      clearCart();
      setSheet('receipt');
      if (pinsOn && settings?.requirePinPerSale) pin.lock();
      if (settings?.autoReceiptPrint !== false) printReceipt(sale, company, receiptCtx).catch(() => {});
      if (smsOn && sale?.customerPhone) sendSms(sale);
      refreshSettings(['inventoryPos', 'paymentMethods']); // the next sale follows any change made on the web
    } catch (err: any) {
      if (err?.cancelled) return;
      const msg = invError(err, 'Sale failed');
      milikAlert('Sale not posted', msg);
      if (msg.toLowerCase().includes('session')) { setSheet(''); loadSession(); }
    } finally { setSubmitting(false); }
  };

  const voidLast = async (reason: string): Promise<boolean> => {
    if (!lastSale) return false;
    try {
      const v = await withApproval((t) => posApi.voidSale(lastSale._id, tillVoidBody(reason, t)), `Void ${lastSale.receiptNumber} (${kes(lastSale.grandTotal)})`);
      setLastSale((p) => (p ? { ...p, ...v, status: 'voided' } : p));
      say(`${lastSale.receiptNumber} voided`);
      return true;
    } catch (err: any) {
      if (!err?.cancelled) milikAlert('Not voided', invError(err, 'The sale was not voided.'));
      return false;
    }
  };

  const sendReturn = useCallback(async (body: Record<string, unknown>, reason: string) => {
    try { return await withApproval((t) => posApi.createReturn({ ...body, ...t }), reason); }
    catch (err: any) { if (err?.cancelled) return null; throw err; }
  }, [withApproval]);

  const moveCash = (type: 'cash_in' | 'cash_out') => async (f: { amount: number; reason: string; account: string }) => {
    if (!(f.amount > 0)) { milikAlert('Amount needed', 'Amount must be greater than zero'); return false; }
    try {
      await withApproval((t) => (type === 'cash_in' ? posApi.cashIn : posApi.cashOut)(sessionId, cashMovementBody(f, t)),
        type === 'cash_out' ? `Cash out ${kes(f.amount)}` : undefined);
      say(type === 'cash_in' ? 'Cash in recorded' : 'Cash out recorded');
      return true;
    } catch (err: any) {
      if (!err?.cancelled) milikAlert('Not recorded', invError(err, 'Failed to record movement'));
      return false;
    }
  };

  // a count off by more than the allowed gap: count again, then a reason and (maybe) a manager PIN
  const [closeStep, setCloseStep] = useState<CloseStep>({ stage: 'count' });
  const closeShift = async (f: Parameters<typeof closeBody>[0]) => {
    try {
      const closedId = sessionId;
      await withApproval((t) => posApi.closeSession(closedId, { ...closeBody(f), ...withTokens(t) }), 'Close this shift with a cash difference');
      setCloseStep({ stage: 'count' });
      setSheet('');
      // now the count is in, show the shift's Z-read: counted vs expected
      posApi.xRead(closedId).then(setCloseResult).catch(() => {});
      setSession(null); setCart([]); setLastSale(null);
      say('Shift closed');
    } catch (e: any) {
      if (e?.cancelled) return;
      const next = closeStepFromError(e);
      if (next) { setCloseStep(next); return; }
      milikAlert('Shift not closed', invError(e, 'Failed to close session'));
    }
  };

  const menuActions: MenuAction[] = [
    { key: 'held', label: 'Held sales', sub: 'Resume a sale put aside', icon: 'play-outline', badge: held.length || undefined },
    { key: 'return', label: 'Return / refund', sub: 'Take goods back against a receipt', icon: 'arrow-undo-outline' },
    { key: 'cash_in', label: 'Cash in', sub: 'Money added to the drawer', icon: 'arrow-down-circle-outline' },
    { key: 'cash_out', label: 'Cash out', sub: 'Money taken from the drawer', icon: 'arrow-up-circle-outline' },
    { key: 'xread', label: 'X-Read', sub: 'Shift totals so far, without closing', icon: 'bar-chart-outline' },
    ...(lastSale ? [{ key: 'receipt', label: `Last sale — ${lastSale.receiptNumber}`, sub: 'Reprint, SMS, return or void', icon: 'receipt-outline' as const }] : []),
    ...(pin.cashier ? [{ key: 'lock', label: `Lock the till (${pin.cashier.name || 'cashier'})`, sub: 'The next cashier signs in with their PIN', icon: 'lock-closed-outline' as const }] : []),
    { key: 'close', label: 'Close shift', sub: 'Count the drawer and end this shift', icon: 'power-outline', danger: true },
    { key: 'leave', label: 'Leave the till', icon: 'exit-outline' },
  ];
  const onMenu = (key: string) => {
    if (key === 'lock') { shut(); pin.lock(); return; }
    if (key === 'leave') { shut(); router.back(); return; }
    if (key === 'return') { setReturnSaleId(null); setSheet('return'); return; }
    if (key === 'held') setHeldNow(Date.now());
    setSheet(key as typeof sheet);
  };

  const serialSheet = serialFor && free ? (
    <SerialSheet
      mode="pick"
      title={serialFor.name}
      subtitle={`Units on the shelf at ${branchName || 'this branch'} · tick each one sold`}
      load={() => posApi.serialsInStock(serialFor._id, locationId)}
      value={cartSerials(cart, serialFor._id)}
      doneLabel="Add to sale"
      onClose={() => setSerialFor(null)}
      onDone={(list) => {
        const had = cartSerials(cart, serialFor._id).length;
        setUnits(serialFor, list);
        if (list.length) say(`✓ ${serialFor.name} × ${list.length}`);
        else if (had) say(`${serialFor.name} removed`);
      }}
    />
  ) : null;

  const cols = Math.max(2, Math.min(5, Math.floor((width - space.md * 2) / 150)));
  const cardW = (width - space.md * 2 - space.sm * (cols - 1)) / cols;
  const renderProduct = useCallback(({ item }: { item: PosProduct }) => <ProductCard product={item} onAdd={add} width={cardW} />, [add, cardW]);

  /* ── 1. Which till is this phone? ─────────────────────────────────── */
  if (!tillId || !till) {
    const groups = tillsByBranch(tills);
    return (
      <View style={[s.dark, { paddingTop: insets.top + space.md, paddingBottom: insets.bottom + space.md }]}>
        <Pressable onPress={() => router.back()} style={s.backBtn} accessibilityLabel="Back" hitSlop={8}>
          <Ionicons name="chevron-back" size={22} color={color.textInverse} />
        </Pressable>
        <ScrollView contentContainerStyle={s.darkBody}>
          <Ionicons name="calculator-outline" size={52} color={color.primaryTint} style={{ alignSelf: 'center' }} />
          <Text style={s.darkTitle}>{tills.length ? 'Which till is this phone?' : 'Set up a till'}</Text>
          {tillsState === 'loading' ? <ActivityIndicator color={color.textInverse} />
            : tillsState === 'failed' ? (
              <View style={{ gap: space.md }}>
                <Text style={s.darkTxt}>The tills could not be loaded.</Text>
                <Button title="Try again" icon="refresh" variant="accent" onPress={loadTills} />
              </View>
            ) : !tills.length ? (
              <Text style={s.darkTxt}>No till you can use yet. Add a till for your shop on the web (Inventory → Tills) — or, if tills exist, ask a manager to add your branch to your till settings.</Text>
            ) : (
              <View style={{ gap: space.md }}>
                {groups.map((g) => (
                  <View key={g.branch} style={{ gap: 6 }}>
                    <Text style={s.darkOver}>{g.branch}</Text>
                    <View style={s.tillGrid}>
                      {g.tills.map((t) => (
                        <Pressable key={t._id} onPress={() => setTillId(t._id)} style={({ pressed }) => [s.tillBtn, pressed && { borderColor: color.accent }]} accessibilityRole="button">
                          <Text style={s.tillName}>{t.name}</Text>
                          <Text style={s.tillSub} numberOfLines={1}>{tillStatus(t)}</Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                ))}
                <Text style={s.darkHint}>Asked once — this phone opens on the same till from now on.</Text>
              </View>
            )}
        </ScrollView>
      </View>
    );
  }

  /* ── 2. Open the shift ────────────────────────────────────────────── */
  if (!session) {
    return (
      <View style={[s.dark, { paddingTop: insets.top + space.md, paddingBottom: insets.bottom + space.md }]}>
        <Pressable onPress={() => router.back()} style={s.backBtn} accessibilityLabel="Back" hitSlop={8}>
          <Ionicons name="chevron-back" size={22} color={color.textInverse} />
        </Pressable>
        <ScrollView contentContainerStyle={s.darkBody} keyboardShouldPersistTaps="handled">
          <Ionicons name="calculator-outline" size={52} color={color.primaryTint} style={{ alignSelf: 'center' }} />
          <Text style={s.darkTitle}>Open shift</Text>
          <Text style={s.darkTxt}>{branchName} — <Text style={{ fontWeight: '800' }}>{till.name}</Text></Text>
          {sessionState === 'loading' ? <ActivityIndicator color={color.textInverse} /> : sessionState === 'failed' ? (
            <View style={{ gap: space.md }}>
              <Text style={s.darkTxt}>Could not check this till’s shift.</Text>
              <Button title="Try again" icon="refresh" variant="accent" onPress={loadSession} />
            </View>
          ) : (
            <View style={s.openCard}>
              <TextField label="Opening float" prefix="KES" value={openingFloat} onChangeText={(v) => setOpeningFloat(v.replace(/[^\d.]/g, ''))}
                keyboardType="decimal-pad" hint="Count the cash in the drawer and enter the amount." />
              <Button title="Open shift" variant="accent" loading={opening} onPress={openShift} />
            </View>
          )}
          <Pressable onPress={changeTill} style={{ alignSelf: 'center', padding: space.sm }} accessibilityRole="button">
            <Text style={s.darkLink}>← Change till</Text>
          </Pressable>
        </ScrollView>
        {/* the shift just closed: counted vs expected */}
        <ShiftClosedSheet result={closeResult} onClose={() => setCloseResult(null)} />
      </View>
    );
  }

  /* ── 3+. Selling ───────────────────────────────────────────────────── */
  const noProductsAtAll = gridState === 'ok' && !products.length && catFilter === 'all';
  return (
    <View style={s.screen}>
      <KeepAwake />
      {/* who and where */}
      <View style={[s.bar, { paddingTop: insets.top + space.xs }]}>
        <Pressable onPress={() => router.back()} hitSlop={8} accessibilityLabel="Leave the till" style={s.barIcon}>
          <Ionicons name="chevron-back" size={22} color={color.textInverse} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={s.barTitle} numberOfLines={1}>{branchName} · {tillName}</Text>
          <Text style={s.barSub} numberOfLines={1}>
            Shift #{session.sessionNumber}{pin.cashier?.name ? ` · ${pin.cashier.name}` : personName(session.openedBy) ? ` · ${personName(session.openedBy)}` : ''}
            {session.openedAt ? ` · ${fmtDateTime(session.openedAt)}` : ''}
          </Text>
        </View>
        {pin.cashier ? (
          <Pressable onPress={pin.lock} hitSlop={6} accessibilityLabel="Lock the till" style={s.barIcon}>
            <Ionicons name="lock-closed-outline" size={20} color={color.textInverse} />
          </Pressable>
        ) : null}
        <Pressable onPress={() => setSheet('menu')} hitSlop={6} accessibilityLabel="Till menu" style={s.barIcon}>
          <Ionicons name="menu" size={22} color={color.textInverse} />
          {held.length ? <View style={s.dot} /> : null}
        </Pressable>
      </View>

      {/* search / scan */}
      <View style={s.searchWrap}>
        <View style={s.search}>
          <Ionicons name="search" size={17} color={color.textFaint} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search name / SKU, or type a barcode"
            placeholderTextColor={color.placeholder}
            style={s.searchInput}
            returnKeyType="search"
            onSubmitEditing={onSearchSubmit}
            autoCorrect={false}
          />
          {searching ? <ActivityIndicator size="small" color={color.primary} /> : null}
          {search ? (
            <Pressable onPress={() => setSearch('')} hitSlop={8} accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={18} color={color.textFaint} />
            </Pressable>
          ) : null}
        </View>
        <Pressable onPress={() => { setLastScan(''); setSheet('scan'); }} style={s.scanBtn} accessibilityLabel="Scan a barcode with the camera">
          <Ionicons name="barcode-outline" size={22} color={color.textInverse} />
        </Pressable>
      </View>

      {flash ? (
        <View style={[s.flash, { backgroundColor: tones[flash.tone].bg, borderColor: tones[flash.tone].border }]}>
          <Text style={[s.flashTxt, { color: tones[flash.tone].fg }]} numberOfLines={1}>{flash.text}</Text>
        </View>
      ) : null}

      {lastSale && !results.length ? (
        <Pressable onPress={() => setSheet('receipt')} style={s.lastSale} accessibilityRole="button">
          <Ionicons name={lastSale.status === 'voided' ? 'ban-outline' : 'checkmark-circle'} size={15} color={lastSale.status === 'voided' ? tones.danger.fg : tones.success.fg} />
          <Text style={s.lastSaleTxt} numberOfLines={1}>
            {lastSale.status === 'voided' ? 'Voided' : 'Sale done'} — {lastSale.receiptNumber} · {kes(lastSale.grandTotal)}
            {Number(lastSale.change) > 0 ? <Text style={{ color: color.accent, fontWeight: '800' }}> · change {kes(lastSale.change)}</Text> : null}
          </Text>
          <Ionicons name="chevron-forward" size={14} color={color.textFaint} />
        </Pressable>
      ) : null}

      {results.length ? (
        <FlatList
          data={results}
          keyExtractor={(p) => p._id}
          renderItem={({ item }) => <SearchRow product={item} onAdd={add} />}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={<Text style={s.resultsHint}>Tap to add · Enter adds the first</Text>}
          contentContainerStyle={{ paddingBottom: 120 + insets.bottom }}
        />
      ) : (
        <>
          {categories.length ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.catsBar} contentContainerStyle={s.cats}>
              {[{ _id: 'all', name: 'All' }, ...categories].map((c) => (
                <Pressable key={c._id} onPress={() => setCatFilter(c._id)} style={[s.cat, catFilter === c._id && s.catOn]} accessibilityRole="button" accessibilityState={{ selected: catFilter === c._id }}>
                  <Text style={[s.catTxt, catFilter === c._id && s.catTxtOn]}>{c.name}</Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
          {gridState === 'loading' && !products.length ? <ActivityIndicator color={color.primary} style={{ marginTop: 48 }} />
            : gridState === 'failed' ? <View style={{ padding: space.lg }}><Notice tone="danger" text="The products could not be loaded." /><Button title="Try again" variant="outline" icon="refresh" onPress={loadProducts} style={{ marginTop: space.sm }} /></View>
            : noProductsAtAll ? (
              <EmptyState icon="barcode-outline" title="No products on the till yet"
                message="Add the items you sell, with their prices, and tick “Sell at the till”. They show here as buttons, and scanning a barcode adds them to the sale." />
            ) : (
              <FlatList
                key={`grid-${cols}`}
                data={products}
                numColumns={cols}
                keyExtractor={(p) => p._id}
                renderItem={renderProduct}
                columnWrapperStyle={{ gap: space.sm }}
                contentContainerStyle={{ padding: space.md, gap: space.sm, paddingBottom: 120 + insets.bottom }}
                initialNumToRender={18}
                maxToRenderPerBatch={18}
                windowSize={7}
                removeClippedSubviews
                refreshing={gridState === 'loading'}
                onRefresh={loadProducts}
                ListEmptyComponent={(
                  <EmptyState icon="pricetags-outline" title="Nothing in this category"
                    action={<Button title="Show all products" variant="outline" compact onPress={() => setCatFilter('all')} />} />
                )}
              />
            )}
        </>
      )}

      {/* the sale, always in reach */}
      <View style={[s.cartBar, { paddingBottom: insets.bottom + space.sm }]}>
        <Pressable onPress={() => setSheet('cart')} style={s.cartInfo} accessibilityRole="button" accessibilityLabel="Open the current sale">
          <View style={s.cartCount}><Text style={s.cartCountTxt}>{cart.length}</Text></View>
          <View style={{ flex: 1 }}>
            <Text style={s.cartLbl}>{cart.length ? 'Current sale' : 'No items yet'}</Text>
            <Text style={s.cartTotal}>{kes(grandTotal)}</Text>
          </View>
          <Ionicons name="chevron-up" size={18} color={color.textMuted} />
        </Pressable>
        <Button title={cart.length ? 'Charge' : 'Add items'} variant="accent" onPress={startCheckout} disabled={!cart.length} style={{ minWidth: 120 }} />
      </View>

      {/* sheets — closed while the till is locked, so nothing sits over the PIN screen */}
      <TillMenu visible={free && sheet === 'menu'} actions={menuActions} onPick={onMenu} onClose={shut} />
      {free && sheet === 'scan' ? <ScannerSheet visible onClose={shut} onCode={lookup} last={lastScan} /> : null}
      <CartSheet
        visible={free && sheet === 'cart'} onClose={shut} cart={cart} totals={totals} pricesIncludeVat={pricesIncludeVat}
        cartDiscount={cartDiscount} setCartDiscount={setCartDiscount} orderRef={form.orderRef} setOrderRef={(v) => setForm({ orderRef: v })}
        onQty={onQty} onDiscount={onDisc} onRemove={onRemove} onSerials={openUnits} onHold={hold}
        overlay={sheet === 'cart' ? serialSheet : null}
        onClear={() => milikAlert('Clear the sale?', 'Every item is removed.', [{ text: 'Keep', style: 'cancel' }, { text: 'Clear', style: 'destructive', onPress: () => { clearCart(); shut(); } }])}
        onCharge={startCheckout}
      />
      <CheckoutSheet
        visible={free && sheet === 'checkout'} onClose={shut} grandTotal={grandTotal} methods={methods} form={form} setForm={setForm}
        showPin={showKraPin(settings)} smsOn={smsOn} setSmsOn={setSmsOn} submitting={submitting} onComplete={checkout} overlay={approvalSheet}
        mpesaPrompt={settings?.mpesaPromptEnabled && sessionId ? { sessionId, locationId, cashierToken: pin.cashierToken || undefined } : null}
      />
      <ReceiptSheet
        key={lastSale?._id || 'none'} sale={lastSale} visible={free && sheet === 'receipt'} onClose={shut} company={company} ctx={receiptCtx}
        smsBusy={smsBusy} onSms={(phone) => lastSale && sendSms(lastSale, phone)}
        onReturn={() => { setReturnSaleId(lastSale?._id || null); setSheet('return'); }}
        onVoid={voidLast} overlay={approvalSheet}
      />
      {free && sheet === 'return' ? <ReturnSheet
        visible sessionId={sessionId} startSaleId={returnSaleId} methods={methods}
        onClose={shut} send={sendReturn} overlay={approvalSheet}
        onDone={(no, total) => { shut(); say(`${no} saved — refunded ${kes(total)}`); loadProducts(); }}
      /> : null}
      <HeldSheet visible={free && sheet === 'held'} held={held} now={heldNow} onClose={shut} onResume={resume} onDiscard={(id) => setHeld((h) => h.filter((x) => x.id !== id))} />
      {free && sheet === 'cash_in' ? <CashMoveSheet visible type="cash_in" sessionNumber={session.sessionNumber} tillName={tillName} onClose={shut} onSave={moveCash('cash_in')} overlay={approvalSheet} /> : null}
      {free && sheet === 'cash_out' ? <CashMoveSheet visible type="cash_out" sessionNumber={session.sessionNumber} tillName={tillName} onClose={shut} onSave={moveCash('cash_out')} overlay={approvalSheet} /> : null}
      {free && sheet === 'xread' ? <XReadSheet visible sessionId={sessionId} onClose={shut} /> : null}
      {free && sheet === 'close' ? <CloseShiftSheet visible sessionNumber={session.sessionNumber} tillName={tillName} branchName={branchName} step={closeStep}
        onRecount={() => setCloseStep({ stage: 'recount', message: 'Count the drawer again.' })} onClose={() => { setCloseStep({ stage: 'count' }); shut(); }} onConfirm={closeShift} overlay={approvalSheet} /> : null}
      {sheet !== 'cart' ? serialSheet : null}
      <CashierLock open={pin.locked} ready={pin.ready && !!settings} tillName={tillName} pinLength={pinLength} onUnlocked={pin.unlock} onExit={() => router.back()} />
    </View>
  );
}

const s = StyleSheet.create({
  screen:      { flex: 1, backgroundColor: color.background },
  dark:        { flex: 1, backgroundColor: color.primary },
  darkBody:    { padding: space.xl, gap: space.lg, flexGrow: 1, justifyContent: 'center' },
  darkTitle:   { fontSize: 20, fontWeight: '800', color: color.textInverse, textAlign: 'center' },
  darkTxt:     { fontSize: 14, lineHeight: 20, color: color.primaryTint, textAlign: 'center' },
  darkOver:    { ...theme.type.overline, color: color.primaryTint },
  darkHint:    { fontSize: 11.5, color: color.primaryTint, textAlign: 'center', opacity: 0.8 },
  darkLink:    { fontSize: 13, fontWeight: '700', color: color.primaryTint },
  backBtn:     { position: 'absolute', top: 0, left: 0, zIndex: 2, padding: space.lg, marginTop: space.xl },
  tillGrid:    { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  tillBtn:     { width: '48.5%', borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)', backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: radius.md, padding: space.md },
  tillName:    { fontSize: 15, fontWeight: '800', color: color.textInverse },
  tillSub:     { fontSize: 11.5, color: color.primaryTint, marginTop: 2 },
  openCard:    { backgroundColor: color.surface, borderRadius: radius.lg, padding: space.lg, gap: space.md },

  bar:         { backgroundColor: color.primary, flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.xs, paddingBottom: space.sm },
  barIcon:     { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  barTitle:    { fontSize: 15, fontWeight: '800', color: color.textInverse },
  barSub:      { fontSize: 11.5, fontWeight: '600', color: color.primaryTint, marginTop: 1 },
  dot:         { position: 'absolute', top: 8, right: 8, width: 8, height: 8, borderRadius: 4, backgroundColor: color.accent },

  searchWrap:  { flexDirection: 'row', gap: space.sm, padding: space.md, paddingBottom: space.sm, backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  search:      { flex: 1, height: 44, flexDirection: 'row', alignItems: 'center', gap: space.sm, borderWidth: 1, borderColor: color.border, borderRadius: radius.sm, paddingHorizontal: space.md },
  searchInput: { flex: 1, fontSize: 14.5, color: color.text, paddingVertical: 0 },
  scanBtn:     { width: 48, height: 44, borderRadius: radius.sm, backgroundColor: color.primary, alignItems: 'center', justifyContent: 'center' },
  resultsHint: { ...theme.type.caption, paddingHorizontal: space.lg, paddingVertical: space.sm },
  flash:       { marginHorizontal: space.md, marginTop: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.sm, borderWidth: StyleSheet.hairlineWidth },
  flashTxt:    { fontSize: 13, fontWeight: '700' },
  lastSale:    { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, paddingVertical: 9, backgroundColor: tones.success.bg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: tones.success.border },
  lastSaleTxt: { flex: 1, fontSize: 12.5, fontWeight: '700', color: tones.success.fg },

  catsBar:     { flexGrow: 0, backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  cats:        { gap: 6, paddingHorizontal: space.md, paddingVertical: space.sm },
  cat:         { height: 32, paddingHorizontal: space.md, borderRadius: radius.sm, borderWidth: 1, borderColor: color.border, justifyContent: 'center' },
  catOn:       { backgroundColor: color.primary, borderColor: color.primary },
  catTxt:      { fontSize: 12.5, fontWeight: '700', color: color.textSecondary },
  catTxtOn:    { color: color.textInverse },

  cartBar:     { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, paddingTop: space.sm, backgroundColor: color.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.border, ...theme.shadow.bar },
  cartInfo:    { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44 },
  cartCount:   { minWidth: 28, height: 28, paddingHorizontal: 6, borderRadius: radius.sm, backgroundColor: color.primary, alignItems: 'center', justifyContent: 'center' },
  cartCountTxt:{ fontSize: 13, fontWeight: '800', color: color.textInverse },
  cartLbl:     { fontSize: 11.5, color: color.textMuted, fontWeight: '600' },
  cartTotal:   { fontSize: 18, fontWeight: '800', color: color.primary, fontVariant: ['tabular-nums'] },
});

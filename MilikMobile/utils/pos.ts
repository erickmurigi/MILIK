// The mobile till (app/(app)/pos/**): types, rules and request builders, ported from the web till
// (MilikClient/src/pages/Inventory/POSTerminal.jsx, ReturnModal.jsx, cashCountMath.js, components/pos/*).
// Pure TypeScript — no React Native — so MilikApi/modules/inventory/mobileTill.test.js can import it and
// replay the exact bodies the phone sends against the real controllers.
import { fmtMoney } from './pmsFormat';
import { priceSale, r2, refundForLine } from './posPricing';

/** Money on the till always reads "KES 1,250.00". */
export const kes = (v: unknown): string => `KES ${fmtMoney(v)}`;

/* ── Shapes the screens read ─────────────────────────────────────────────── */

export type Ref = { _id: string; name?: string } | string | null | undefined;
export type PosUser = { _id?: string; name?: string; surname?: string; otherNames?: string; username?: string; email?: string } | null | undefined;

export type Till = {
  _id: string; name: string;
  location?: { _id: string; name?: string } | string | null;
  openSession?: { _id?: string; sessionNumber?: string; openedAt?: string; openedBy?: PosUser } | null;
};

export type PosSession = {
  _id: string; sessionNumber?: string; status?: string; openedAt?: string; openingFloat?: number;
  till?: { _id: string; name?: string } | string | null;
  location?: { _id: string; name?: string } | string | null;
  openedBy?: PosUser;
};

export type PosSettings = {
  pricesIncludeVat?: boolean; maxDiscountPercent?: number;
  cashierPins?: boolean; requirePinPerSale?: boolean; pinIdleLockMinutes?: number;
  autoReceiptPrint?: boolean; receiptHeader?: string; receiptFooter?: string; receiptPaper?: '80' | '58' | string;
  showVATBreakdown?: boolean; showCashierName?: boolean; showReceiptNumber?: boolean;
  kraETIMSEnabled?: boolean; etimsCompany?: { enabled?: boolean } | null;
  blindClose?: boolean;
  /** till PINs are this many digits for the whole company (4 or 6) */
  pinLength?: number;
  /** the cashier can send an M-Pesa PIN prompt to the customer's phone from checkout */
  mpesaPromptEnabled?: boolean;
};

export type PayMethod = { code: string; name: string; requireRef: boolean; refLabel: string };

export type PosProduct = {
  _id: string; name: string; sku?: string; barcode?: string; sellingPrice: number; costPrice?: number;
  vatRate?: number; unitOfMeasure?: string; trackStock?: boolean; reorderLevel?: number;
  /** serial-tracked (phones, laptops): each unit sold is named by its serial / IMEI */
  serialized?: boolean; trackBatches?: boolean;
  stockBalance?: number; stockQty?: number;
  category?: { _id: string; name?: string } | string | null;
};

export type CartLine = {
  _key: number; productId: string; productName: string; sku: string;
  unitPrice: number; costPrice: number; vatRate: number; discount: number; qty: number; trackStock: boolean;
  /** serial-tracked line: the units picked (qty is always their number) */
  serials?: string[];
};

export type CartDiscount = { type: 'amount' | 'percent'; value: string };
/** stkRequest: paid through an M-Pesa prompt from the till — the server takes the amount and code from it */
export type PaymentLine = { method: string; amount: string; ref?: string; stkRequest?: string };

/** An M-Pesa prompt sent from the till (GET /pos/mpesa/:id). */
export type MpesaPrompt = {
  _id: string; status: 'pending' | 'paid' | 'failed' | 'used'; phone?: string; amount: number;
  paidAmount?: number; receiptNumber?: string; paidAt?: string; message?: string;
};

export type HeldSale = {
  id: number; label: string; cart: CartLine[]; payments: PaymentLine[];
  customerName: string; customerPhone: string; notes: string; cartDiscount: CartDiscount; orderRef: string;
  parkedAt: string;
};

export type SaleLineDoc = {
  _id: string; product?: Ref; productName?: string; sku?: string; qty: number; unitPrice?: number; discount?: number;
  vatRate?: number; vatAmount?: number; lineTotal?: number; netAmount?: number;
  qtyReturned?: number; amountReturned?: number; vatReturned?: number;
  /** serial-tracked: the units sold on this line, and those already brought back */
  serials?: string[]; serialsReturned?: string[];
  /** dual-SIM phones: IMEI 2 of each unit in serials, same order */
  serials2?: string[];
};

export type EtimsInfo = {
  status?: string; invoiceNumber?: string; receiptSignature?: string; internalData?: string; error?: string;
} | null | undefined;

export type SaleDoc = {
  _id: string; receiptNumber?: string; createdAt?: string; status?: string;
  location?: { _id?: string; name?: string } | string | null;
  session?: { _id?: string; till?: { name?: string } | string | null } | string | null;
  cashier?: PosUser & { fullName?: string };
  customerName?: string; customerPhone?: string; customerPin?: string; notes?: string;
  lines?: SaleLineDoc[]; payments?: { method: string; amount: number; ref?: string }[];
  subtotal?: number; totalDiscount?: number; totalVat?: number; grandTotal?: number; change?: number;
  pricesIncludeVat?: boolean; returnedTotal?: number; smsSentAt?: string; etims?: EtimsInfo;
};

export type XReadSummary = {
  blind?: boolean; openingFloat?: number; cashSales?: number; mpesaSales?: number; cardSales?: number; creditSales?: number;
  totalCashIn?: number; totalCashOut?: number; cashRefunds?: number; expectedCash?: number; countedCash?: number; cashVariance?: number;
  totalSales?: number; totalRefunds?: number; netSales?: number; salesCount?: number; refundCount?: number; voidCount?: number;
  /** several PIN cashiers on one drawer: what each rang up (money hidden while blind) */
  byCashier?: { cashier: string | null; name: string; salesCount: number; voidCount: number; totalSales?: number; cashSales?: number }[];
};
export type XRead = {
  session: PosSession & { closingFloat?: number; status?: string };
  summary: XReadSummary;
  movements?: { _id: string; type: string; amount: number; reason?: string; createdAt?: string }[];
};

/* ── Small helpers ───────────────────────────────────────────────────────── */

export const idOf = (ref: unknown): string =>
  ref && typeof ref === 'object' ? String((ref as { _id?: unknown })._id ?? '') : String(ref ?? '');
export const nameOfRef = (ref: unknown): string =>
  ref && typeof ref === 'object' && typeof (ref as { name?: unknown }).name === 'string' ? (ref as { name: string }).name : '';
export const personName = (u: PosUser): string =>
  !u ? '' : [u.otherNames, u.surname].filter(Boolean).join(' ') || u.name || u.username || '';

/** Unwraps { success, data } (the server's reply) to data. */
export const unwrap = <T>(body: unknown): T => {
  const b = body as { data?: unknown } | null | undefined;
  return (b && typeof b === 'object' && 'data' in b ? b.data : b) as T;
};
export const listOf = <T>(body: unknown): T[] => {
  const d = unwrap<unknown>(body);
  return Array.isArray(d) ? (d as T[]) : [];
};

// fallback if the company's payment methods haven't loaded yet (same as the web)
export const DEFAULT_METHODS: PayMethod[] = [
  { code: 'cash',   name: 'Cash',   requireRef: false, refLabel: '' },
  { code: 'mpesa',  name: 'M-Pesa', requireRef: true,  refLabel: 'M-Pesa Code' },
  { code: 'card',   name: 'Card',   requireRef: false, refLabel: 'Card Auth' },
  { code: 'credit', name: 'Credit', requireRef: false, refLabel: '' },
];
export const methodsFrom = (rows: { code: string; name: string; requireRef?: boolean; refLabel?: string }[]): PayMethod[] =>
  rows.length ? rows.map((m) => ({ code: m.code, name: m.name, requireRef: Boolean(m.requireRef), refLabel: m.refLabel || '' })) : DEFAULT_METHODS;

export const methodLabel = (code: string, methods: PayMethod[] = DEFAULT_METHODS): string =>
  methods.find((m) => m.code === code)?.name
  ?? (code === 'mpesa' ? 'M-Pesa' : String(code || '').charAt(0).toUpperCase() + String(code || '').slice(1));

/** Where this phone remembers its till, per company (kept on the phone). */
export const deviceKey = (companyId: string) => `milik:pos:device:${companyId || '-'}`;
/** Held sales and the sale being built, per company + till (kept on the phone). */
export const draftKey = (companyId: string, tillId: string) => `milik:pos:draft:${companyId || '-'}:${tillId || '-'}`;
/** The PIN cashier signed in on this till (kept on the phone until the token runs out). */
export const cashierKey = (companyId: string, tillId: string) => `milik:pos:cashier:${companyId || '-'}:${tillId || '-'}`;

/** Tills grouped by branch for the "Which till is this phone?" screen. */
export const tillsByBranch = (tills: Till[]): { branch: string; tills: Till[] }[] => {
  const map = new Map<string, Till[]>();
  for (const t of tills) {
    const k = nameOfRef(t.location) || 'Other';
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(t);
  }
  return [...map.entries()].map(([branch, list]) => ({ branch, tills: list }));
};
export const tillStatus = (t: Till): string =>
  t.openSession ? `Open · ${personName(t.openSession.openedBy) || t.openSession.sessionNumber || ''}` : 'Closed';

/** The customer KRA PIN field only shows when the company's eTIMS is on (like the web). */
export const showKraPin = (s: PosSettings | null | undefined): boolean => Boolean(s?.kraETIMSEnabled && s?.etimsCompany?.enabled);

/** Stock figure for a product card: the balance at the till's branch. */
export const stockOf = (p: PosProduct): number | null => {
  const v = p.stockBalance ?? p.stockQty;
  return v === undefined || v === null ? null : Number(v);
};
export const stockState = (p: PosProduct): 'out' | 'low' | 'ok' | 'none' => {
  const qty = stockOf(p);
  if (p.trackStock === false || qty === null) return 'none';
  if (qty <= 0) return 'out';
  if (qty <= Number(p.reorderLevel ?? 0)) return 'low';
  return 'ok';
};

/* ── Cart ────────────────────────────────────────────────────────────────── */

/** Serial-tracked product: the till asks which units (by serial / IMEI) instead of adding one more. */
export const isSerialPos = (p: Pick<PosProduct, 'serialized' | 'trackStock'> | null | undefined): boolean =>
  Boolean(p?.serialized && p.trackStock !== false);
const cleanSerial = (v: unknown) => String(v ?? '').trim().toUpperCase();

/** Adds one of the product (or one more of a line already there). */
export const addToCart = (cart: CartLine[], product: PosProduct, nextKey: number): CartLine[] => {
  if (cart.some((l) => l.productId === product._id)) {
    return cart.map((l) => (l.productId === product._id ? { ...l, qty: r2(l.qty + 1) } : l));
  }
  return [...cart, {
    _key: nextKey,
    productId: product._id,
    productName: product.name,
    sku: product.sku || '',
    unitPrice: Number(product.sellingPrice) || 0,
    costPrice: Number(product.costPrice) || 0,
    vatRate: Number(product.vatRate) || 0,
    discount: 0,
    qty: 1,
    trackStock: product.trackStock !== false,
  }];
};
export const setLineQty = (cart: CartLine[], key: number, qty: number): CartLine[] =>
  qty <= 0 ? cart.filter((l) => l._key !== key)
    // a serial line's quantity is the units picked: it only changes by picking
    : cart.map((l) => (l._key === key && !l.serials ? { ...l, qty } : l));

/**
 * Sets the units of a serial product on the sale (the line is made, changed, or removed when none are left). Serials are
 * cleaned and de-duplicated; qty is their number.
 */
export const setCartSerials = (cart: CartLine[], product: PosProduct, serials: string[], nextKey: number): CartLine[] => {
  const list = [...new Set(serials.map(cleanSerial).filter(Boolean))];
  const has = cart.some((l) => l.productId === product._id);
  if (!list.length) return cart.filter((l) => l.productId !== product._id);
  if (has) return cart.map((l) => (l.productId === product._id ? { ...l, serials: list, qty: list.length } : l));
  const [line] = addToCart([], product, nextKey);
  return [...cart, { ...line, serials: list, qty: list.length }];
};
/** Adds one unit (a scanned serial) of a serial product; a serial already on the sale is left alone. */
export const addSerialToCart = (cart: CartLine[], product: PosProduct, serial: string, nextKey: number): CartLine[] => {
  const have = cart.find((l) => l.productId === product._id)?.serials ?? [];
  return setCartSerials(cart, product, [...have, serial], nextKey);
};
/** The serials already on the sale for this product. */
export const cartSerials = (cart: CartLine[], productId: string): string[] => cart.find((l) => l.productId === productId)?.serials ?? [];
export const setLineDiscount = (cart: CartLine[], key: number, discount: number): CartLine[] =>
  cart.map((l) => (l._key === key ? { ...l, discount: Math.max(0, Number(discount) || 0) } : l));

export const emptyDiscount = (): CartDiscount => ({ type: 'amount', value: '' });
export const emptyPayments = (): PaymentLine[] => [{ method: 'cash', amount: '' }];

/**
 * The sale's totals, exactly like the web: the bill discount is spread over the lines as per-unit discounts
 * (the shape the server takes), then everything is priced by posPricing — the server's own function.
 */
export const saleTotals = (cart: CartLine[], cartDiscount: CartDiscount, pricesIncludeVat: boolean) => {
  const subtotal = r2(cart.reduce((s, l) => s + l.unitPrice * l.qty, 0));
  const totalLineDisc = r2(cart.reduce((s, l) => s + l.discount * l.qty, 0));
  const lineNet = r2(subtotal - totalLineDisc);
  const cartDiscAmt = Math.min(lineNet, cartDiscount.type === 'percent'
    ? r2(lineNet * Math.min(100, Math.max(0, Number(cartDiscount.value || 0))) / 100)
    : r2(Math.max(0, Number(cartDiscount.value || 0))));
  const saleLines = cart.map((l) => {
    let discount = l.discount;
    if (cartDiscAmt > 0 && lineNet > 0 && l.qty > 0) {
      const share = r2(cartDiscAmt * ((l.unitPrice - l.discount) * l.qty) / lineNet);
      discount = Math.min(l.unitPrice, r2(l.discount + share / l.qty));
    }
    return {
      product: l.productId, qty: l.qty, unitPrice: l.unitPrice, discount, vatRate: l.vatRate,
      // serial-tracked: the very units handed over (qty = their number)
      ...(l.serials?.length ? { serials: l.serials } : {}),
    };
  });
  const priced = priceSale(saleLines, { pricesIncludeVat });
  return {
    subtotal, totalLineDisc, lineNet, cartDiscAmt, saleLines,
    totalVat: priced.totalVat, grandTotal: priced.grandTotal, totalDiscount: priced.totalDiscount, priced,
  };
};
export type SaleLineBody = ReturnType<typeof saleTotals>['saleLines'][number];

/** Name for a held sale: the order ref, else the customer, else "Hold #n". */
export const holdLabel = (orderRef: string, customerName: string, count: number): string =>
  orderRef.trim() || customerName.trim() || `Hold #${count + 1}`;
export const heldTotal = (h: HeldSale): number => r2(h.cart.reduce((s, l) => s + (l.unitPrice - l.discount) * l.qty, 0));

/* ── Checkout ────────────────────────────────────────────────────────────── */

/* Quick tender buttons: the exact amount, then the next round figures a customer is likely to hand over. */
export const quickCash = (total: unknown): number[] => {
  const t = Number(total || 0);
  if (!(t > 0)) return [];
  const up = (step: number) => Math.ceil(t / step) * step;
  const out = [up(50), up(100), up(500), up(1000), ...[500, 1000, 2000, 5000].filter((n) => n > t)];
  return [...new Set(out.filter((n) => n > t))].sort((a, b) => a - b).slice(0, 4);
};

export const payTotalOf = (payments: PaymentLine[]): number => r2(payments.reduce((s, p) => s + Number(p.amount || 0), 0));
/** Change shown on the checkout: what was handed over (or the payments) less the total. */
export const changeDue = (amountTendered: string, payments: PaymentLine[], grandTotal: number): number =>
  r2(Number(amountTendered || payTotalOf(payments)) - grandTotal);

/** Why the sale can't be charged yet ('' when it can) — the same checks as the web, in the same order. */
export const checkoutProblem = (
  { cartCount, payments, grandTotal, customerName, customerPhone = '', methods }:
  { cartCount: number; payments: PaymentLine[]; grandTotal: number; customerName: string; customerPhone?: string; methods: PayMethod[] },
): string => {
  if (!cartCount) return 'Add items to the sale first';
  const payTotal = payTotalOf(payments);
  if (payTotal < grandTotal) return `Short by ${kes(grandTotal - payTotal)} — adjust payment amount`;
  const methodOf = (code: string) => methods.find((m) => m.code === code);
  const missing = payments.find((p) => !p.stkRequest && methodOf(p.method)?.requireRef && !String(p.ref || '').trim());
  if (missing) return `Enter the ${methodOf(missing.method)?.refLabel || 'reference'} for ${methodOf(missing.method)?.name || missing.method}`;
  const onCredit = payments.some((p) => p.method === 'credit');
  if (onCredit && !customerName.trim()) return "A credit sale needs the customer's name";
  if (onCredit && !normalizePhone(customerPhone)) return "A credit sale needs the customer's phone number";
  return '';
};

/**
 * Payment lines as sent. Cash handed over beyond the payment lines is change: it is added to the last cash
 * line so the server works out the change and keeps only the money actually taken (web handleCheckout).
 */
export const outgoingPayments = (payments: PaymentLine[], amountTendered: string) => {
  const out = payments.map((p) => (p.stkRequest
    ? { method: 'mpesa', amount: Number(p.amount || 0), stkRequest: p.stkRequest }
    : { method: p.method, amount: Number(p.amount || 0), ...(p.ref ? { ref: String(p.ref).trim() } : {}) }));
  const extraCash = r2(Number(amountTendered || 0) - payTotalOf(payments));
  const cashIdx = out.map((p) => p.method).lastIndexOf('cash');
  if (extraCash > 0 && cashIdx >= 0) out[cashIdx].amount = r2(out[cashIdx].amount + extraCash);
  return out;
};

export type PinTokens = { cashierToken?: string; approvalToken?: string; approvalTokens?: Record<string, string> };

/** A credit customer as the till's lookup returns them (GET /inventory/credit-customers/lookup). */
export type CreditCustomerHit = {
  key: string; customerName: string; customerPhone: string; owes: number; openSales: number;
  creditLimit: number | null; overLimit: boolean; oldestDays: number;
};

/** The same phone however it was typed (MilikApi services/posCredit.js normalizePhone): 07… / 01…, or '' when too short. */
export const normalizePhone = (phone: string): string => {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.startsWith('254') && d.length === 12) d = `0${d.slice(3)}`;
  else if (d.length === 9 && /^[17]/.test(d)) d = `0${d}`;
  return d.length >= 9 ? d : '';
};

/** POST /pos/sales — the same body as the web's createSale. */
export const saleBody = (f: {
  location: string; session: string; saleLines: SaleLineBody[]; payments: PaymentLine[]; amountTendered: string;
  customerName: string; customerPhone: string; customerPin: string; notes: string; orderRef: string;
}, tokens: PinTokens = {}) => ({
  location: f.location,
  session: f.session,
  lines: f.saleLines,
  payments: outgoingPayments(f.payments, f.amountTendered),
  customerName: f.customerName,
  customerPhone: f.customerPhone,
  customerPin: f.customerPin,
  notes: [f.notes, f.orderRef ? `Ref: ${f.orderRef}` : ''].filter(Boolean).join(' | '),
  ...withTokens(tokens),
});

/** cashierToken / approvalToken go in the body (the web does the same); undefined ones are left out. */
export const withTokens = ({ cashierToken, approvalToken, approvalTokens }: PinTokens) => ({
  ...(cashierToken ? { cashierToken } : {}),
  ...(approvalToken ? { approvalToken } : {}),
  ...(approvalTokens && Object.keys(approvalTokens).length ? { approvalTokens } : {}),
});

/** A KRA PIN as typed: capitals, at most 11 characters. */
export const cleanPinInput = (v: string) => v.toUpperCase().slice(0, 11);

/* ── Till PINs and manager approval (web components/pos) ─────────────────── */

type ApiErr = { response?: { status?: number; data?: { code?: string; approvalAction?: string; message?: string; direction?: string } }; message?: string } | null | undefined;

/** Server said a manager must approve: the approval action ("override" | "void" | "refund" | "cashout") or null. */
export const approvalNeeded = (err: unknown): string | null => {
  const e = err as ApiErr;
  return (e?.response?.status === 403 && e.response.data?.code === 'APPROVAL_REQUIRED' && e.response.data.approvalAction) || null;
};
/** Server said the cashier PIN session is over: lock the till. */
export const cashierPinExpired = (err: unknown): boolean => (err as ApiErr)?.response?.data?.code === 'CASHIER_PIN_EXPIRED';
export const pinErrorMessage = (err: unknown): string =>
  (err as ApiErr)?.response?.data?.message || (err as ApiErr)?.message || 'Something went wrong, try again';

export const APPROVAL_LABELS: Record<string, string> = {
  override: 'Price change',
  void: 'Void sale',
  refund: 'Refund',
  cashout: 'Cash out',
  credit: 'Credit sale',
  creditLimit: 'Going over the credit limit',
  cashDiff: 'Closing with a cash difference',
};

export type CashierSignIn = { token: string; userId?: string; name?: string; expiresAt: number };
/** What the phone keeps after a PIN sign-in (verifyPin's reply → token with its end time). */
export const cashierFromVerify = (result: { token?: string; userId?: string; name?: string; expiresIn?: number } | null | undefined, now = Date.now()): CashierSignIn | null =>
  result?.token ? { token: result.token, userId: result.userId, name: result.name, expiresAt: now + (Number(result.expiresIn) || 12 * 3600) * 1000 } : null;
export const cashierStillGood = (c: CashierSignIn | null | undefined, now = Date.now()): boolean => Boolean(c?.token && (!c.expiresAt || c.expiresAt > now));
/** Lock now? — the token ran out, or nobody touched the till for idleMinutes (0 = never). */
export const shouldLock = (c: CashierSignIn | null, lastActivity: number, idleMinutes: number, now = Date.now()): boolean => {
  if (!c) return false;
  const idleMs = Math.max(0, Number(idleMinutes) || 0) * 60000;
  return (Boolean(c.expiresAt) && now >= c.expiresAt) || (idleMs > 0 && now - lastActivity >= idleMs);
};

/* ── Cash in / out, close ────────────────────────────────────────────────── */

export const cashMovementBody = (f: { amount: number; reason: string; account: string }, tokens: PinTokens = {}) => ({
  amount: f.amount,
  reason: f.reason,
  account: f.account || undefined,
  ...withTokens(tokens),
});

// Note-and-coin drawer count maths (web cashCountMath.js; the server re-adds the rows in posBlindClose.tallyCashCount).
export const NOTES = [1000, 500, 200, 100, 50];
export const COINS = [40, 20, 10, 5, 1];
export type CashCount = Record<number, string | number | undefined>;
export const cashCountRows = (count: CashCount | null | undefined) =>
  [...NOTES, ...COINS].map((denom) => ({ denom, qty: Math.max(0, Math.floor(Number(count?.[denom] || 0))) })).filter((r) => r.qty > 0);
export const cashCountTotal = (count: CashCount | null | undefined) =>
  Math.round(cashCountRows(count).reduce((s, r) => s + r.denom * r.qty, 0) * 100) / 100;

/** POST /pos/sessions/:id/close — the note-and-coin rows, or one typed total. */
export type CloseStage = 'count' | 'recount' | 'reason';
export type CloseStep = { stage: CloseStage; message?: string; short?: boolean };

export const closeBody = (f: { byTotal: boolean; total: string; count: CashCount; notes?: string; stage?: CloseStage; reason?: string; reasonNote?: string }) => ({
  ...(f.byTotal ? { closingFloat: Number(f.total || 0) } : { cashCount: cashCountRows(f.count) }),
  ...(f.notes?.trim() ? { notes: f.notes.trim() } : {}),
  ...(f.stage && f.stage !== 'count' ? { recount: true } : {}),
  ...(f.stage === 'reason' ? { varianceReason: f.reason || '', varianceNote: (f.reasonNote || '').trim() } : {}),
});

/** Closing a shift off by more than the allowed gap (MilikApi services/tillShortages.js): what to do next, or null. */
export const closeStepFromError = (err: unknown): CloseStep | null => {
  const d = (err as ApiErr)?.response?.data;
  if (d?.code === 'CASH_COUNT_OFF') return { stage: 'recount', message: d.message };
  if (d?.code === 'CASH_DIFF_REASON') return { stage: 'reason', message: d.message, short: d.direction !== 'over' };
  return null;
};

// why a till count is off; "Cash missing" only when short (web posPinUtils CASH_DIFF_REASONS)
export const CASH_DIFF_REASONS: { value: string; label: string; shortOnly?: boolean }[] = [
  { value: 'miscount', label: 'Counting mistake' },
  { value: 'wrong_change', label: 'Wrong change given' },
  { value: 'unrecorded_movement', label: 'Cash in / out not recorded' },
  { value: 'missing_cash', label: 'Cash missing', shortOnly: true },
  { value: 'other', label: 'Other' },
];

export const varianceLabel = (v: number): { label: string; tone: 'success' | 'danger' | 'warning' } =>
  Math.abs(v) < 0.01 ? { label: 'Balanced', tone: 'success' } : v < 0 ? { label: 'Short', tone: 'danger' } : { label: 'Over', tone: 'warning' };

/* ── Returns (web ReturnModal.jsx) ───────────────────────────────────────── */

export type RefundLine = { method: string; amount: string; ref: string };

/** What this sale took by each method, as the default way to give it back. */
export const defaultRefunds = (sale: Pick<SaleDoc, 'payments'>, amount: number): RefundLine[] => {
  const methods = [...new Set((sale.payments || []).filter((p) => p.amount > 0).map((p) => p.method))];
  return [{ method: methods.length === 1 ? methods[0] : 'cash', amount: amount > 0 ? String(amount) : '', ref: '' }];
};

/** A serial line's units that can still come back. */
export const serialsLeft = (l: Pick<SaleLineDoc, 'serials' | 'serialsReturned'>): string[] => {
  const back = new Set(l.serialsReturned || []);
  return (l.serials || []).filter((x) => !back.has(x));
};

/**
 * Each line with how many can still come back and what the chosen qty refunds. A serial line's qty is the units ticked in
 * `picks` (lineId → serials), so the server is told exactly which ones came back.
 */
export const returnLines = (sale: Pick<SaleDoc, 'lines'> | null | undefined, qty: Record<string, string>, picks: Record<string, string[]> = {}) =>
  (sale?.lines || []).map((l) => {
    const left = r2(Number(l.qty) - Number(l.qtyReturned || 0));
    const serialLine = Boolean(l.serials?.length);
    const available = serialLine ? serialsLeft(l) : [];
    const picked = serialLine ? (picks[l._id] || []).filter((x) => available.includes(x)) : [];
    const q = serialLine ? Math.min(picked.length, left) : Math.min(Math.max(Number(qty[l._id] || 0), 0), left);
    return { ...l, left, q, picked, available, refund: q > 0 ? refundForLine(l, q) : null };
  });
export const returnTotal = (lines: ReturnType<typeof returnLines>) => r2(lines.reduce((s, l) => s + (l.refund?.lineTotal || 0), 0));
export const saleHasReturnable = (s: Pick<SaleDoc, 'lines'>) => (s.lines || []).some((l) => Number(l.qtyReturned || 0) < Number(l.qty) - 1e-9);

/** Why the return can't be saved yet ('' when it can). */
export const returnProblem = (
  { lines, reason, refunds, total, needsTill, till }:
  { lines: ReturnType<typeof returnLines>; reason: string; refunds: RefundLine[]; total: number; needsTill: boolean; till: string },
): string => {
  if (!lines.some((l) => l.q > 0)) return 'Enter how many of each item are coming back';
  if (!reason.trim()) return 'Give a reason for the return';
  const paid = r2(refunds.reduce((s, p) => s + Number(p.amount || 0), 0));
  if (Math.abs(paid - total) > 0.009) return `Refund ${kes(total)} in total`;
  if (needsTill && !till) return 'Choose the open till the cash comes out of';
  return '';
};

/** POST /pos/returns — the same body as the web's ReturnModal. damaged[lineId] = not going back on the shelf. */
export const returnBody = (
  f: { saleId: string; lines: ReturnType<typeof returnLines>; damaged: Record<string, boolean>; refunds: RefundLine[]; session: string; reason: string },
  tokens: PinTokens = {},
) => ({
  sale: f.saleId,
  lines: f.lines.filter((l) => l.q > 0).map((l) => ({
    saleLine: l._id, qty: l.q, restock: !f.damaged[l._id],
    ...(l.picked?.length ? { serials: l.picked } : {}),
  })),
  refunds: f.refunds.filter((p) => Number(p.amount) > 0).map((p) => ({ method: p.method, amount: Number(p.amount), ref: p.ref })),
  session: f.session || undefined,
  reason: f.reason.trim(),
  ...withTokens(tokens),
});

/** POST /pos/sales/:id/void */
export const tillVoidBody = (reason: string, tokens: PinTokens = {}) => ({ voidReason: reason.trim(), ...withTokens(tokens) });

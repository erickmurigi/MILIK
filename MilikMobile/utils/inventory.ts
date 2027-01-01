// Shared constants, types and request builders for the Inventory / POS screens
// (app/(app)/inventory/**). Money / date formatting lives in ./pmsFormat, list hooks in ../hooks/usePmsList.
// The request builders are also imported by the API contract tests (MilikApi/modules/inventory/mobileContract.test.js),
// so what the screens send is exactly what the tests replay against the real controllers.

import type { ComponentProps } from 'react';
import type { Ionicons } from '@expo/vector-icons';
import { apiError } from './pmsFormat';
import { cwMessage, toneCfg, type ToneCfg } from './carwash';

export type IconName = ComponentProps<typeof Ionicons>['name'];

export const INV  = '#0B3B2E';   // Milik green (was a module-specific brown)
export const INVL = '#EAF2EE';
export const INVBG = '#F4F6F5';

/** Message for a failed Inventory call, with "Permission denied for x.y" made readable. */
export const invError = (err: unknown, fallback: string): string => cwMessage(apiError(err, fallback));

/** Name of a populated ref ({ name }), '' for a bare id / null. */
export const nameOf = (ref: unknown): string =>
  ref && typeof ref === 'object' && typeof (ref as { name?: unknown }).name === 'string' ? (ref as { name: string }).name : '';

/**
 * Display name of a populated user. The API populates "name username surname otherNames" but the User model only stores
 * surname / otherNames, so `name` is normally absent.
 */
export const userName = (u: unknown): string => {
  if (!u || typeof u !== 'object') return '';
  const x = u as { name?: string; surname?: string; otherNames?: string; username?: string };
  return (x.name || [x.otherNames, x.surname].filter(Boolean).join(' ') || x.username || '').trim();
};

// ─── Numbers ───────────────────────────────────────────────────────────────────

/** Quantity without trailing zeros, at most 3 dp: 12 -> "12", 2.5 -> "2.5", 1234.5 -> "1,234.5". */
export const fmtQty = (n: unknown): string => {
  const v = Number(n);
  const safe = Number.isFinite(v) ? v : 0;
  const [int, dec] = Number(safe.toFixed(3)).toString().split('.');
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (dec ? `.${dec}` : '');
};

/** Text box -> positive number (0 when empty / invalid). */
export const toNum = (text: string): number => {
  const v = Number(String(text ?? '').trim());
  return Number.isFinite(v) ? v : 0;
};

export const round2 = (n: number): number => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

// ─── Dates ─────────────────────────────────────────────────────────────────────

/**
 * The server buckets `?date=` by ITS clock (UTC), so a Kenyan sale at 01:00 lands on the previous day. The list / summary
 * endpoints also take from / to: `from` is inclusive and `to` (a start of day) is extended by one day, so sending the
 * device's local midnight for both selects exactly the local calendar day.
 */
export const dayParams = (day: string): { from: string; to: string } => {
  const [y, m, d] = day.split('-').map(Number);
  const start = new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0).toISOString();
  return { from: start, to: start };
};

/** "YYYY-MM-DD" shifted by n days (local calendar arithmetic, no UTC shift). */
export const shiftDay = (day: string, n: number): string => {
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
};

// ─── Products ──────────────────────────────────────────────────────────────────

type UserRef = { name?: string; username?: string; surname?: string; otherNames?: string };

export type Product = {
  _id: string;
  name: string;
  /** set by the products list: below cost, or under the company's target margin (Settings → POS) */
  marginFlag?: 'below_cost' | 'low' | null;
  sku?: string | null;
  barcode?: string | null;
  category?: { _id?: string; name?: string } | string | null;
  unitOfMeasure?: string;
  costPrice?: number;
  sellingPrice?: number;
  vatRate?: number;
  reorderLevel?: number;
  trackStock?: boolean;
  serialized?: boolean;
  /** serial-tracked: what identifies a unit — any serial, one IMEI, or two IMEIs (dual-SIM phones) */
  serialKind?: SerialKind;
  description?: string;
  active?: boolean;
  vatType?: 'standard' | 'zero_rated' | 'exempt';
  brand?: string;
  supplierCode?: string;
  preferredSupplier?: { _id?: string; name?: string } | string | null;
  reorderQty?: number;
  minPrice?: number;
  allowDiscount?: boolean;
  sellOnPos?: boolean;
  trackBatches?: boolean;
  /** stock / batch / serial / service (the server may send it; itemTypeOf works it out from the switches) */
  itemType?: ItemType;
  /** total on hand across every location (?withStock=true) */
  stockBalance?: number;
  stockByLocation?: { location: string; locationName: string; balance: number }[];
};

/** Same rule as the server's low-stock report: tracked, a reorder level is set, and on-hand has reached it. */
export const isLowStock = (p: Pick<Product, 'trackStock' | 'reorderLevel' | 'stockBalance'>): boolean =>
  !!p.trackStock && Number(p.reorderLevel) > 0 && Number(p.stockBalance ?? 0) <= Number(p.reorderLevel);

/** Selling price is stored without VAT (the POS adds vatRate on top). */
export const priceInclVat = (p: Pick<Product, 'sellingPrice' | 'vatRate'>): number =>
  round2(Number(p.sellingPrice || 0) * (1 + Number(p.vatRate || 0) / 100));

/** Gross margin % on the ex-VAT selling price; null when there is no selling price. */
export const marginPct = (p: Pick<Product, 'sellingPrice' | 'costPrice'>): number | null => {
  const sell = Number(p.sellingPrice || 0);
  if (sell <= 0) return null;
  return ((sell - Number(p.costPrice || 0)) / sell) * 100;
};

export type LowStockRow = { product: Product; balance: number; reorderLevel: number; deficit: number };

// ─── Stock movements ───────────────────────────────────────────────────────────

export type MovementType =
  'purchase' | 'sale' | 'return' | 'transfer_out' | 'transfer_in' | 'adjustment' | 'writeoff' | 'opening';

export type StockMovement = {
  _id: string;
  type: MovementType | string;
  qty: number;                       // signed: + in, - out
  unitCost?: number;
  totalCost?: number;
  reference?: string;
  notes?: string;
  batch?: string;
  expiryDate?: string | null;
  /** stock card only (one product, no other filter): on hand after this movement */
  balanceAfter?: number;
  createdAt: string;
  product?: { _id?: string; name?: string; sku?: string; unitOfMeasure?: string } | null;
  location?: { _id?: string; name?: string } | null;
  createdBy?: UserRef | null;
};

export const MOVEMENT_STYLE: Record<string, ToneCfg & { icon: IconName }> = {
  purchase:     { ...toneCfg('success', 'Purchase'),     icon: 'arrow-down-circle-outline' },
  sale:         { ...toneCfg('info',    'Sale'),         icon: 'arrow-up-circle-outline'   },
  return:       { ...toneCfg('info',    'Return'),       icon: 'return-down-back-outline'  },
  transfer_out: { ...toneCfg('warning', 'Transfer out'), icon: 'arrow-forward-circle-outline' },
  transfer_in:  { ...toneCfg('brand',   'Transfer in'),  icon: 'arrow-back-circle-outline' },
  adjustment:   { ...toneCfg('neutral', 'Adjustment'),   icon: 'swap-horizontal-outline'   },
  writeoff:     { ...toneCfg('danger',  'Write-off'),    icon: 'trash-outline'             },
  opening:      { ...toneCfg('neutral', 'Opening'),      icon: 'albums-outline'            },
  pos_void:     { ...toneCfg('neutral', 'Sale void'),    icon: 'close-circle-outline'      },
};

/** Filter chips. "Transfer" is both directions (the API takes a comma list). */
export const MOVEMENT_FILTERS: { key: string; label: string }[] = [
  { key: '',                          label: 'All'        },
  { key: 'purchase',                  label: 'Purchase'   },
  { key: 'sale',                      label: 'Sale'       },
  { key: 'adjustment',                label: 'Adjustment' },
  { key: 'writeoff',                  label: 'Write-off'  },
  { key: 'return',                    label: 'Return'     },
  { key: 'transfer_out,transfer_in',  label: 'Transfer'   },
  { key: 'opening',                   label: 'Opening'    },
];

/** Manual entry types the server accepts on POST /inventory/stock-movements. */
export const MANUAL_TYPES = ['adjustment', 'writeoff'] as const;
export type ManualType = typeof MANUAL_TYPES[number];

export const MANUAL_TYPE_HELP: Record<ManualType, string> = {
  adjustment: 'Count correction: the physical count differs from the system balance.',
  writeoff:   'Damaged, expired or lost stock: always reduces the balance.',
};

/**
 * Body for POST /inventory/stock-movements. The user types a positive quantity and picks a direction; the server wants a
 * signed qty (a write-off is always an outflow). `notes` is the audit-trail reason.
 */
export const stockEntryBody = (f: {
  location: string; product: string; type: ManualType; direction: 'in' | 'out'; qty: number; notes: string;
}) => ({
  location: f.location,
  product: f.product,
  type: f.type,
  qty: f.type === 'writeoff' || f.direction === 'out' ? -Math.abs(f.qty) : Math.abs(f.qty),
  notes: f.notes.trim(),
});

// ─── Purchase orders ───────────────────────────────────────────────────────────

export type POStatus = 'draft' | 'sent' | 'partially_received' | 'received' | 'cancelled';

export const PO_STATUS: Record<string, ToneCfg> = {
  draft:              toneCfg('neutral', 'Draft'),
  sent:               toneCfg('info',    'Sent'),
  partially_received: toneCfg('warning', 'Partial receipt'),
  received:           toneCfg('success', 'Received'),
  cancelled:          toneCfg('neutral', 'Cancelled'),
};

export const PO_FILTERS: { key: string; label: string }[] = [
  { key: '',                   label: 'All'       },
  { key: 'draft',              label: 'Draft'     },
  { key: 'sent',               label: 'Sent'      },
  { key: 'partially_received', label: 'Partial'   },
  { key: 'received',           label: 'Received'  },
  { key: 'cancelled',          label: 'Cancelled' },
];

export type POLine = {
  _id: string;
  product?: { _id?: string; name?: string; sku?: string; unitOfMeasure?: string; costPrice?: number; trackBatches?: boolean; serialized?: boolean } | null;
  qtyOrdered: number;
  qtyReceived: number;
  /** typed in the order's VAT mode (excl. or incl. VAT) */
  unitCost: number;
  /** 0 = exempt / zero-rated */
  vatRate?: number;
  netCost?: number;
  vatAmount?: number;
  /** incl. VAT */
  totalCost: number;
};

export type PoReceipt = {
  _id: string;
  grnRef?: string;
  receivedAt?: string;
  status?: 'active' | 'cancelled';
  cancelReason?: string;
  glStatus?: string;
  /** unitCost = what each unit went into stock at (no VAT); vatAmount = the VAT on the line */
  lines?: { _id?: string; product?: { name?: string } | null; qty: number; unitCost: number; vatRate?: number; vatAmount?: number; serials?: string[] }[];
  extraCosts?: { status?: string; payTo?: string; amount?: number; vatAmount?: number }[];
};

export type PurchaseOrder = {
  _id: string;
  poNumber: string;
  status: POStatus | string;
  supplier?: { _id?: string; name?: string; phone?: string; email?: string; contactName?: string; paymentTermsDays?: number } | null;
  location?: { _id?: string; name?: string } | null;
  lines?: POLine[];
  receipts?: PoReceipt[];
  orderDate?: string;
  expectedDate?: string | null;
  receivedAt?: string | null;
  vatMode?: PoVatMode;
  /** before VAT */
  subtotal?: number;
  vatTotal?: number;
  /** incl. VAT */
  totalAmount: number;
  notes?: string;
  createdBy?: UserRef | null;
};

// VAT on purchase orders (same as the web and the server): the order says how its prices were typed; each line has its own
// rate (0 = exempt / zero-rated). Stock is valued without the VAT, which is claimed back.
export type PoVatMode = 'exclusive' | 'inclusive' | 'none';
// "No VAT" isn't a choice: VAT is switched on per line, and an order with no VAT line is saved as 'none'.
export const PO_VAT_MODES: { key: PoVatMode; label: string; sub: string }[] = [
  { key: 'exclusive', label: 'Excl. VAT', sub: 'VAT added on top' },
  { key: 'inclusive', label: 'Incl. VAT', sub: 'VAT inside the price' },
];
export const DEFAULT_VAT_RATE = 16;
export const poVatModeOf = (v: unknown): PoVatMode => (v === 'exclusive' || v === 'inclusive' ? v : 'none');
/** 'Unit cost excl. VAT' / 'Unit cost incl. VAT' / 'Unit cost'. */
export const poCostLabel = (mode: PoVatMode): string =>
  mode === 'inclusive' ? 'Unit cost incl. VAT' : mode === 'exclusive' ? 'Unit cost excl. VAT' : 'Unit cost';

/** Money for qty x price at rate%, typed in mode: { net, vat, gross } (the web's poLineMoney, the server's lineMoney). */
export const poLineMoney = (qty: unknown, price: unknown, rate: unknown, mode: PoVatMode) => {
  const gross0 = round2(Number(qty) * Number(price));
  const rt = mode === 'none' ? 0 : Math.max(0, Number(rate) || 0);
  if (!rt) return { net: gross0, vat: 0, gross: gross0 };
  if (mode === 'inclusive') {
    const vat = round2(gross0 - (gross0 * 100) / (100 + rt));
    return { net: round2(gross0 - vat), vat, gross: gross0 };
  }
  const vat = round2((gross0 * rt) / 100);
  return { net: gross0, vat, gross: round2(gross0 + vat) };
};

/** A delivery's value incl. VAT (stock cost x qty + the VAT on each line). */
export const poReceiptValue = (r: Pick<PoReceipt, 'lines'>): number =>
  round2((r.lines ?? []).reduce((s, l) => s + Number(l.qty || 0) * Number(l.unitCost || 0) + Number(l.vatAmount || 0), 0));
/** Extra costs the supplier charged on the delivery (incl. their VAT): owed to them too. */
export const poSupplierExtras = (r: Pick<PoReceipt, 'extraCosts'>): number =>
  round2((r.extraCosts ?? []).filter(c => c.status === 'active' && c.payTo === 'supplier')
    .reduce((s, c) => s + Number(c.amount || 0) + Number(c.vatAmount || 0), 0));

// what web + server allow: receive in draft / sent / partial; send a draft; cancel a draft or sent order
export const canReceivePO = (status: string) => ['draft', 'sent', 'partially_received'].includes(status);
export const canSendPO    = (status: string) => status === 'draft';
export const canCancelPO  = (status: string) => ['draft', 'sent'].includes(status);

export const outstanding = (l: Pick<POLine, 'qtyOrdered' | 'qtyReceived'>): number =>
  Math.max(0, Number(l.qtyOrdered || 0) - Number(l.qtyReceived || 0));

/**
 * Body for POST /inventory/purchase-orders/:id/receive-goods. Lines with nothing to receive are dropped. A batch-tracked
 * product must come with its batch number (the server refuses the delivery without one); the expiry date is optional.
 */
export const receiveBody = (
  rows: { lineId: string; qty: number; unitCost: number; batchNumber?: string; expiryDate?: string; serials?: string[] }[],
  grnRef?: string,
) => ({
  ...(grnRef && grnRef.trim() ? { grnRef: grnRef.trim() } : {}),
  lines: rows.filter(r => r.qty > 0).map(r => ({
    lineId: r.lineId, qtyReceived: r.qty, unitCost: r.unitCost,
    ...(r.batchNumber && r.batchNumber.trim() ? { batchNumber: r.batchNumber.trim() } : {}),
    ...(r.batchNumber && r.batchNumber.trim() && r.expiryDate ? { expiryDate: r.expiryDate } : {}),
    // serial-tracked: one serial per unit received
    ...(r.serials && r.serials.length ? { serials: cleanSerials(r.serials) } : {}),
  })),
});

/** Body for PUT /inventory/purchase-orders/:id that marks a draft as sent (the server only merges the fields it is given). */
export const markSentBody = () => ({ status: 'sent' as const });

// ─── POS sales ─────────────────────────────────────────────────────────────────

export type SaleLine = {
  _id?: string; productName?: string; sku?: string; qty: number; unitPrice: number; discount?: number;
  vatRate?: number; vatAmount?: number; lineTotal?: number;
  serials?: string[]; serialsReturned?: string[];
};

export type PosSale = {
  _id: string;
  receiptNumber?: string;
  status: 'completed' | 'voided' | string;
  lines?: SaleLine[];
  payments?: { method: string; amount: number; ref?: string }[];
  subtotal?: number;
  totalDiscount?: number;
  totalVat?: number;
  grandTotal: number;
  amountTendered?: number;
  change?: number;
  customerName?: string;
  customerPhone?: string;
  notes?: string;
  location?: { name?: string } | null;
  cashier?: UserRef | null;
  voidedBy?: UserRef | null;
  voidedAt?: string | null;
  voidReason?: string;
  createdAt: string;
};

export type SalesSummary = {
  count: number; subtotal: number; totalDiscount: number; totalVat: number; grandTotal: number;
  byPaymentMethod: Record<string, number>;
};

export const SALE_FILTERS: { key: string; label: string }[] = [
  { key: 'completed', label: 'Completed' },
  { key: 'voided',    label: 'Voided'    },
  { key: '',          label: 'All'       },
];

export const PAY_LABEL: Record<string, string> = { cash: 'Cash', mpesa: 'M-Pesa', card: 'Card', credit: 'Credit' };
export const payLabel = (m: string): string =>
  PAY_LABEL[m] ?? (String(m || '—').charAt(0).toUpperCase() + String(m || '').slice(1));

export const saleCustomer = (s: Pick<PosSale, 'customerName' | 'customerPhone'>): string =>
  s.customerName || s.customerPhone || 'Walk-in';

/** Body for POST /pos/sales/:id/void - the server rejects an empty reason. */
export const voidBody = (reason: string) => ({ voidReason: reason.trim() });

/** Missing keys from a summary answer become zeros so the tiles never show NaN. */
export const normalizeSummary = (d: any): SalesSummary => ({
  count: Number(d?.count) || 0,
  subtotal: Number(d?.subtotal) || 0,
  totalDiscount: Number(d?.totalDiscount) || 0,
  totalVat: Number(d?.totalVat) || 0,
  grandTotal: Number(d?.grandTotal) || 0,
  byPaymentMethod: d?.byPaymentMethod && typeof d.byPaymentMethod === 'object' ? d.byPaymentMethod : {},
});

// ═══════════════════════════════════════════════════════════════════════════════
// Back office: dashboard, catalogue, buying and stock control. Everything below is plain data in, data out
// (no React Native), so MilikApi/modules/inventory/mobileBackOffice.test.js can replay it against the controllers.
// Wording and rules follow the web pages in MilikClient/src/pages/Inventory/*.
// ═══════════════════════════════════════════════════════════════════════════════

export const round3 = (n: number): number => Math.round((Number(n) || 0) * 1000) / 1000;

/** Id of a populated ref ({ _id }) or a bare id; '' for nothing. */
export const idOf = (ref: unknown): string => {
  if (!ref) return '';
  if (typeof ref === 'object') return String((ref as { _id?: unknown })._id ?? '');
  return String(ref);
};

/** "YYYY-MM-DD" from an ISO date the server sent ('' when none). */
export const isoDay = (d: unknown): string => (d ? String(d).slice(0, 10) : '');

/** "YYYY-MM-DD" n days later (local calendar). */
export const addDays = (day: string, n: number): string => shiftDay(day, Math.round(Number(n) || 0));

/** +3 / -2.5 / 0 */
export const signedQty = (n: number): string => `${Number(n) > 0 ? '+' : Number(n) < 0 ? '−' : ''}${fmtQty(Math.abs(Number(n) || 0))}`;

/** Tone for a gain / loss figure. */
export const gainTone = (n: number): 'success' | 'danger' | undefined =>
  Number(n) > 0 ? 'success' : Number(n) < 0 ? 'danger' : undefined;

/** Locations the stock pages pick from (GET /inventory/locations?active=true). */
export type InvLocation = {
  _id: string; name: string; code?: string; type?: 'warehouse' | 'retail' | 'counter' | string;
  address?: string; phone?: string; isDefault?: boolean; active?: boolean;
};
export type InvCategory = { _id: string; name: string; active?: boolean };

// ─── Dashboard (GET /inventory/dashboard?date=YYYY-MM-DD) ──────────────────────

export type InvDashboard = {
  date: string;
  sales: {
    count: number; takings: number; grossTakings: number; refunds: number; refundCount: number; vat: number;
    discount: number; netSales: number; cost: number; grossProfit: number; margin: number | null; voids: number;
    byMethod: Record<string, number>;
  };
  topProducts: { product: string; name: string; qty: number; revenue: number }[];
  trend: { date: string; total: number; count: number }[];
  counts: {
    openSessions: number; openPurchaseOrders: number; openPurchaseValue: number; inTransit: number; lowStock: number; outOfStock: number;
  };
  stockValue: number;
  inTransitValue: number;
  expiring: { count: number; value: number; expired: number };
  recentSales: (Pick<PosSale, '_id' | 'receiptNumber' | 'status' | 'grandTotal' | 'customerName' | 'customerPhone' | 'createdAt' | 'cashier'>
    & { payments?: { method: string }[] })[];
};

const n0 = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** Missing keys become zeros / empty lists so a tile never shows NaN. */
export const normalizeDashboard = (d: any): InvDashboard => {
  const s = d?.sales ?? {};
  const c = d?.counts ?? {};
  return {
    date: String(d?.date || ''),
    sales: {
      count: n0(s.count), takings: n0(s.takings), grossTakings: n0(s.grossTakings), refunds: n0(s.refunds),
      refundCount: n0(s.refundCount), vat: n0(s.vat), discount: n0(s.discount), netSales: n0(s.netSales), cost: n0(s.cost),
      grossProfit: n0(s.grossProfit), margin: s.margin === null || s.margin === undefined ? null : n0(s.margin), voids: n0(s.voids),
      byMethod: s.byMethod && typeof s.byMethod === 'object' ? s.byMethod : {},
    },
    topProducts: Array.isArray(d?.topProducts) ? d.topProducts : [],
    trend: Array.isArray(d?.trend) ? d.trend : [],
    counts: {
      openSessions: n0(c.openSessions), openPurchaseOrders: n0(c.openPurchaseOrders), openPurchaseValue: n0(c.openPurchaseValue),
      inTransit: n0(c.inTransit), lowStock: n0(c.lowStock), outOfStock: n0(c.outOfStock),
    },
    stockValue: n0(d?.stockValue),
    inTransitValue: n0(d?.inTransitValue),
    expiring: { count: n0(d?.expiring?.count), value: n0(d?.expiring?.value), expired: n0(d?.expiring?.expired) },
    recentSales: Array.isArray(d?.recentSales) ? d.recentSales : [],
  };
};

/** Payment mix, biggest first, zero rows dropped, with each method's share of the total. */
export const paymentMix = (byMethod: Record<string, number>): { method: string; amount: number; pct: number }[] => {
  const rows = Object.entries(byMethod || {}).map(([method, v]) => ({ method, amount: n0(v) })).filter(r => r.amount > 0)
    .sort((a, b) => b.amount - a.amount);
  const total = rows.reduce((t, r) => t + r.amount, 0);
  return rows.map(r => ({ ...r, pct: total > 0 ? Math.round((r.amount / total) * 100) : 0 }));
};

// ─── Item type (one choice that sets the stock switches, as the server's productsController) ─

export type ItemType = 'stock' | 'batch' | 'serial' | 'service';
export const ITEM_TYPES: { key: ItemType; label: string; tag: string; help: string }[] = [
  { key: 'stock',   label: 'Stock item',        tag: '',        help: 'Counted by quantity: stock goes down with every sale and up with every delivery.' },
  { key: 'batch',   label: 'Batches & expiry',  tag: 'Batches', help: 'Deliveries ask for a batch number and expiry date. The till sells the earliest expiry first and refuses expired stock.' },
  { key: 'serial',  label: 'Serial numbers',    tag: 'Serial',  help: 'Each unit has its own serial or IMEI. Deliveries, transfers, write-offs and sales name the exact units.' },
  { key: 'service', label: 'Service (no stock)', tag: 'Service', help: 'Not counted: delivery, labour, fees. Sales never touch stock.' },
];
/** Same rule as the server: not tracked → service; serialized → serial; batches → batch; else stock. */
export const itemTypeOf = (p: Pick<Product, 'trackStock' | 'serialized' | 'trackBatches' | 'itemType'> | null | undefined): ItemType =>
  !p ? 'stock' : p.trackStock === false ? 'service' : p.serialized ? 'serial' : p.trackBatches ? 'batch' : 'stock';
/** "Serial" / "Batches" / "Service" tag for a list row ('' for a plain stock item). */
export const itemTypeTag = (p: Pick<Product, 'trackStock' | 'serialized' | 'trackBatches'> | null | undefined): string =>
  ITEM_TYPES.find(t => t.key === itemTypeOf(p))?.tag ?? '';
export const isSerialProduct = (p: Pick<Product, 'trackStock' | 'serialized'> | null | undefined): boolean =>
  !!p && !!p.serialized && p.trackStock !== false;

// ─── Serial numbers / IMEIs ────────────────────────────────────────────────────

/** Same cleaning as the server (services/stockSerials.js): trimmed, capitals, blanks dropped. */
export const cleanSerial = (v: unknown): string => String(v ?? '').trim().toUpperCase();
export const cleanSerials = (list: unknown): string[] =>
  (Array.isArray(list) ? list : String(list ?? '').split(/[\n,;]+/)).map(cleanSerial).filter(Boolean);
/** What identifies a unit of a serial-tracked product (same as the server's serialKind). */
export type SerialKind = 'serial' | 'imei' | 'dual_imei';
export const SERIAL_KINDS: { key: SerialKind; label: string; help: string }[] = [
  { key: 'serial',    label: 'Serial number',       help: 'Any serial number. Laptops, TVs, appliances.' },
  { key: 'imei',      label: 'IMEI (single SIM)',   help: 'One IMEI per phone: 15 digits, checked as it is scanned.' },
  { key: 'dual_imei', label: 'Two IMEIs (dual SIM)', help: 'IMEI 1 then IMEI 2 for every phone, kept on one unit. Either IMEI finds it.' },
];
export const serialKindOf = (p: Pick<Product, 'serialKind'> | null | undefined): SerialKind =>
  p?.serialKind === 'imei' || p?.serialKind === 'dual_imei' ? p.serialKind : 'serial';

/** 15 digits whose last one is the Luhn check digit (every real IMEI). */
export const isImei = (code: string): boolean => {
  if (!/^\d{15}$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i += 1) {
    let d = code.charCodeAt(i) - 48;
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
};
/** "A/B" (a new dual-SIM phone: IMEI 1 / IMEI 2) → "A · B" for display; a plain serial as it is. */
export const unitLabel = (entry: string): string => entry.split('/').join(' · ');

/** Adds a serial once (cleaned); the list is returned unchanged when it is blank or already there. */
export const addSerial = (list: string[], serial: string): string[] => {
  const s = cleanSerial(serial);
  return !s || list.includes(s) ? list : [...list, s];
};
/** "S/N A1, A2" ('' for none). */
export const serialsText = (list: string[] | null | undefined, max = 6): string => {
  const l = list ?? [];
  if (!l.length) return '';
  return `S/N ${l.slice(0, max).map(unitLabel).join(', ')}${l.length > max ? ` +${l.length - max} more` : ''}`;
};
/** Why a serial line can't post ('' when it can): exactly one serial per unit. */
export const serialCountProblem = (name: string, qty: number, serials: string[] | null | undefined): string => {
  const need = Math.abs(Number(qty) || 0);
  const have = (serials ?? []).length;
  if (!Number.isInteger(need)) return `${name} is counted in whole units (serial numbers)`;
  if (new Set(serials ?? []).size !== have) return `A serial number is listed twice for ${name}`;
  return have === need ? '' : `${name} needs ${need} serial number${need === 1 ? '' : 's'} (${have} entered)`;
};

export type SerialStatus = 'in_stock' | 'sold' | 'in_transit' | 'returned' | 'removed';
export const SERIAL_STATUS: Record<string, ToneCfg> = {
  in_stock:   toneCfg('success', 'In stock'),
  sold:       toneCfg('info',    'Sold'),
  in_transit: toneCfg('warning', 'In transit'),
  returned:   toneCfg('neutral', 'Returned'),
  removed:    toneCfg('danger',  'Removed'),
};
export const SERIAL_FILTERS: { key: string; label: string }[] = [
  { key: '', label: 'All' }, { key: 'in_stock', label: 'In stock' }, { key: 'sold', label: 'Sold' },
  { key: 'in_transit', label: 'In transit' }, { key: 'returned', label: 'Returned' }, { key: 'removed', label: 'Removed' },
];

type SaleRef = { _id?: string; receiptNumber?: string; customerName?: string; customerPhone?: string; createdAt?: string; status?: string } | null;

/** GET /inventory/stock-movements/serials (list) — one unit. */
export type SerialUnit = {
  _id: string; serial: string; status: SerialStatus | string;
  /** dual-SIM phones: IMEI 2 (serial is IMEI 1) */
  serial2?: string;
  product?: { _id?: string; name?: string; sku?: string; serialKind?: SerialKind } | null;
  location?: { _id?: string; name?: string } | null;
  receivedAt?: string | null; soldAt?: string | null; lastType?: string; lastRef?: string;
  posSale?: SaleRef; updatedAt?: string;
};
/** GET /inventory/stock-movements/serials/history?serial=X — each unit with that serial, with every move. */
export type SerialHistory = SerialUnit & {
  history?: {
    _id: string; type: string; qty: number; reference?: string; notes?: string; createdAt: string;
    location?: { _id?: string; name?: string } | null; createdBy?: UserRef | null; sale?: SaleRef;
  }[];
};
/** "Sold on R-00012 to Jane · 0712…" for a unit ('' when not sold). */
export const serialSaleText = (s: SaleRef | undefined): string =>
  !s ? '' : [s.receiptNumber ? `Receipt ${s.receiptNumber}` : '', s.customerName || s.customerPhone || 'Walk-in'].filter(Boolean).join(' · ');

// ─── Products: create / edit form ──────────────────────────────────────────────

export const UOM_OPTIONS = ['pcs', 'units', 'kg', 'g', 'ltr', 'ml', 'm', 'cm', 'box', 'pack', 'dozen', 'bag', 'roll', 'sheet', 'pair', 'set'] as const;

/** "0z" = 0% zero-rated (vatType zero_rated), "0" = 0% exempt: they are different KRA eTIMS tax categories (C / A). */
export type VatKey = '16' | '8' | '0z' | '0';
export const VAT_OPTIONS: { key: VatKey; label: string; short: string }[] = [
  { key: '16', label: '16% (Standard)',  short: '16%'  },
  { key: '8',  label: '8% (Reduced)',    short: '8%'   },
  { key: '0z', label: '0% (Zero-rated)', short: 'Zero' },
  { key: '0',  label: '0% (Exempt)',     short: 'Exempt' },
];
export const vatPctOf = (k: VatKey): number => (k === '0z' ? 0 : Number(k));
export const vatTypeOf = (k: VatKey): 'standard' | 'zero_rated' | 'exempt' =>
  k === '0z' ? 'zero_rated' : vatPctOf(k) > 0 ? 'standard' : 'exempt';
export const vatKeyOf = (p: Pick<Product, 'vatRate' | 'vatType'>): VatKey => {
  const r = Number(p.vatRate ?? 16);
  if (r === 0) return p.vatType === 'zero_rated' ? '0z' : '0';
  return r === 8 ? '8' : '16';
};
export const vatText = (p: Pick<Product, 'vatRate' | 'vatType'>): string =>
  VAT_OPTIONS.find(o => o.key === vatKeyOf(p))?.label ?? `${Number(p.vatRate || 0)}%`;

export type ProductForm = {
  name: string; brand: string; sku: string; barcode: string; category: string; unitOfMeasure: string; description: string;
  costPrice: string; sellingPrice: string; markup: string; vatRate: VatKey; minPrice: string;
  allowDiscount: boolean; sellOnPos: boolean;
  preferredSupplier: string; supplierCode: string; reorderLevel: string; reorderQty: string;
  itemType: ItemType;
  /** serial items: serial / one IMEI / two IMEIs */
  serialKind: SerialKind;
};

export const emptyProductForm = (): ProductForm => ({
  name: '', brand: '', sku: '', barcode: '', category: '', unitOfMeasure: 'pcs', description: '',
  costPrice: '', sellingPrice: '', markup: '', vatRate: '16', minPrice: '', allowDiscount: true, sellOnPos: true,
  preferredSupplier: '', supplierCode: '', reorderLevel: '0', reorderQty: '0',
  itemType: 'stock', serialKind: 'serial',
});

/** Markup % on cost, 1 dp; '' when there is no cost (or no price). */
export const markupOf = (cost: string | number, price: string | number): string =>
  Number(cost) > 0 && price !== '' && price !== null && price !== undefined
    ? (((Number(price) - Number(cost)) / Number(cost)) * 100).toFixed(1)
    : '';

/** Selling price from a cost and a markup %; null when it can't be worked out. */
export const priceFromMarkup = (cost: string | number, markup: string): string | null => {
  const c = Number(cost || 0);
  const m = Number(markup);
  return c > 0 && markup !== '' && Number.isFinite(m) ? (c * (1 + m / 100)).toFixed(2) : null;
};

export const productToForm = (p: Product): ProductForm => ({
  name: p.name || '', brand: p.brand || '', sku: p.sku || '', barcode: p.barcode || '',
  category: idOf(p.category), unitOfMeasure: p.unitOfMeasure || 'pcs', description: p.description || '',
  costPrice: String(p.costPrice ?? ''), sellingPrice: String(p.sellingPrice ?? ''), markup: markupOf(p.costPrice ?? 0, String(p.sellingPrice ?? '')),
  vatRate: vatKeyOf(p), minPrice: Number(p.minPrice) > 0 ? String(p.minPrice) : '',
  allowDiscount: p.allowDiscount !== false, sellOnPos: p.sellOnPos !== false,
  preferredSupplier: idOf(p.preferredSupplier), supplierCode: p.supplierCode || '',
  reorderLevel: String(p.reorderLevel ?? '0'), reorderQty: String(p.reorderQty ?? '0'),
  itemType: itemTypeOf(p), serialKind: serialKindOf(p),
});

/** Same checks, same order and wording as the web form; null when the form can be saved. */
export const productFormError = (f: ProductForm): string | null => {
  const price = Number(f.sellingPrice || 0);
  if (!f.name.trim()) return 'Enter the product name';
  if (f.sellingPrice.trim() === '' || !Number.isFinite(Number(f.sellingPrice)) || price < 0) return 'Enter the selling price';
  if (!Number.isFinite(Number(f.costPrice || 0)) || Number(f.costPrice || 0) < 0) return 'Cost price cannot be negative';
  if (!f.unitOfMeasure.trim()) return 'Enter the unit of measure';
  if (Number(f.minPrice || 0) > price) return 'The lowest price is above the selling price';
  if (f.itemType !== 'service' && Number(f.reorderLevel || 0) < 0) return 'Reorder level cannot be negative';
  if (f.itemType !== 'service' && Number(f.reorderQty || 0) < 0) return 'Reorder quantity cannot be negative';
  return null;
};

/** Body for POST /inventory/products and PUT /inventory/products/:id (same keys as the web form sends). */
export const productBody = (f: ProductForm) => {
  const vatPct = vatPctOf(f.vatRate);
  return {
    name: f.name.trim(),
    brand: f.brand.trim(),
    sku: f.sku.trim(),
    barcode: f.barcode.trim(),
    category: f.category || null,
    unitOfMeasure: f.unitOfMeasure.trim(),
    description: f.description.trim(),
    costPrice: Number(f.costPrice || 0),
    sellingPrice: Number(f.sellingPrice || 0),
    vatRate: vatPct,
    vatType: vatTypeOf(f.vatRate),
    minPrice: Number(f.minPrice || 0),
    allowDiscount: f.allowDiscount,
    sellOnPos: f.sellOnPos,
    preferredSupplier: f.preferredSupplier || null,
    supplierCode: f.supplierCode.trim(),
    // a service has nothing to reorder
    reorderLevel: f.itemType === 'service' ? 0 : Number(f.reorderLevel || 0),
    reorderQty: f.itemType === 'service' ? 0 : Number(f.reorderQty || 0),
    // one choice; the server sets trackStock / trackBatches / serialized from it
    itemType: f.itemType,
    ...(f.itemType === 'serial' ? { serialKind: f.serialKind } : {}),
  };
};

/**
 * The web form's "Per unit" block. `pricesIncludeVat` is the POS setting: when on, the selling price already holds VAT.
 * net = what the business keeps per unit before cost; gross = what the customer pays.
 */
export const perUnit = (
  f: Pick<ProductForm, 'costPrice' | 'sellingPrice' | 'vatRate' | 'minPrice'>, pricesIncludeVat: boolean,
) => {
  const cost = Number(f.costPrice || 0);
  const price = Number(f.sellingPrice || 0);
  const vatPct = vatPctOf(f.vatRate);
  const net = pricesIncludeVat ? price / (1 + vatPct / 100) : price;
  const gross = pricesIncludeVat ? price : price * (1 + vatPct / 100);
  const profit = net - cost;
  const minPrice = Number(f.minPrice || 0);
  return {
    cost, price, vatPct, net: round2(net), gross: round2(gross), vat: round2(gross - net), profit: round2(profit),
    margin: net > 0 ? (profit / net) * 100 : null,
    minBelowCost: minPrice > 0 && cost > 0 && (pricesIncludeVat ? minPrice / (1 + vatPct / 100) : minPrice) < cost,
  };
};

/** One line under the item type choice. */
export const stockModeText = (f: Pick<ProductForm, 'itemType'>): string => ITEM_TYPES.find(t => t.key === f.itemType)?.help ?? '';

// ─── Batches (products with "Batches & expiry" on) ────────────────────────────

export type InvBatch = {
  _id: string; batchNumber: string; expiryDate?: string | null; qtyOnHand: number; receivedAt?: string;
  location?: { _id?: string; name?: string } | null;
  product?: { _id?: string; name?: string; sku?: string; unitOfMeasure?: string; costPrice?: number } | null;
  value?: number;
  /** whole days to the expiry date (negative = expired); null with no expiry */
  daysLeft?: number | null;
};

const dmy = (d: unknown): string => {
  if (!d) return '';
  const s = String(d).slice(0, 10).split('-');
  return s.length === 3 ? `${s[2]}/${s[1]}/${s[0]}` : '';
};

/** "Batch A12 exp 31/01/2027" for a movement, '' when it has no batch. */
export const batchText = (e: { batch?: string; expiryDate?: string | null }): string =>
  e?.batch ? `Batch ${e.batch}${e.expiryDate ? ` exp ${dmy(e.expiryDate)}` : ''}` : '';

/** One batch on hand: "A12 · 6 · exp 31/01/2027". */
export const lotText = (b: Pick<InvBatch, 'batchNumber' | 'qtyOnHand' | 'expiryDate'>): string =>
  [b.batchNumber || 'Unbatched', fmtQty(b.qtyOnHand), b.expiryDate ? `exp ${dmy(b.expiryDate)}` : ''].filter(Boolean).join(' · ');

export const EXPIRY_WINDOWS: { key: string; label: string }[] = [
  { key: '30',      label: '30 days' },
  { key: '60',      label: '60 days' },
  { key: '90',      label: '90 days' },
  { key: 'expired', label: 'Expired' },
];

/** Pill for an expiring batch: Expired / Today / "12 days". */
export const expiryState = (b: Pick<InvBatch, 'daysLeft'>): { tone: 'danger' | 'warning' | 'neutral'; text: string } => {
  const d = b.daysLeft;
  if (d === null || d === undefined) return { tone: 'neutral', text: 'No expiry' };
  if (d < 0) return { tone: 'danger', text: 'Expired' };
  if (d === 0) return { tone: 'danger', text: 'Today' };
  return { tone: d <= 30 ? 'warning' : 'neutral', text: `${d} day${d === 1 ? '' : 's'}` };
};

/** What the stock entry screen is opened with to write off exactly this batch (web: Expiring Stock → write off). */
export const batchWriteOffDraft = (b: InvBatch) => ({
  type: 'writeoff' as const,
  location: idOf(b.location),
  product: idOf(b.product),
  qty: String(b.qtyOnHand),
  batch: b.batchNumber || '',
  notes: b.daysLeft !== null && b.daysLeft !== undefined && b.daysLeft < 0 ? `Expired ${dmy(b.expiryDate)}` : '',
});

// ─── Suppliers ─────────────────────────────────────────────────────────────────

export type BankDetails = { bankName: string; branchName: string; accountName: string; accountNumber: string; mobileNumber: string };

export type Supplier = {
  _id: string; name: string; contactName?: string; phone?: string; email?: string; kraPin?: string; address?: string;
  city?: string; notes?: string; paymentTermsDays?: number; leadTimeDays?: number; bankDetails?: Partial<BankDetails>;
  active?: boolean;
};

/** GET /inventory/suppliers/:id → summary: what we owe them and their orders. */
export type SupplierSummary = {
  owed: number; accountCode: string; openOrders: number; lastOrder: { poNumber: string; orderDate: string } | null;
};

export const KRA_PIN = /^[AP]\d{9}[A-Z]$/;
/** A PIN was typed and doesn't look like P051234567B. */
export const pinLooksWrong = (pin: string): boolean => !!pin.trim() && !KRA_PIN.test(pin.trim().toUpperCase());

export type SupplierForm = {
  name: string; contactName: string; phone: string; email: string; kraPin: string; address: string; city: string; notes: string;
  paymentTermsDays: string; leadTimeDays: string; bankDetails: BankDetails;
};

const emptyBank = (): BankDetails => ({ bankName: '', branchName: '', accountName: '', accountNumber: '', mobileNumber: '' });

export const emptySupplierForm = (): SupplierForm => ({
  name: '', contactName: '', phone: '', email: '', kraPin: '', address: '', city: '', notes: '',
  paymentTermsDays: '0', leadTimeDays: '0', bankDetails: emptyBank(),
});

export const supplierToForm = (s: Supplier): SupplierForm => ({
  name: s.name || '', contactName: s.contactName || '', phone: s.phone || '', email: s.email || '', kraPin: s.kraPin || '',
  address: s.address || '', city: s.city || '', notes: s.notes || '',
  paymentTermsDays: String(s.paymentTermsDays ?? 0), leadTimeDays: String(s.leadTimeDays ?? 0),
  bankDetails: { ...emptyBank(), ...Object.fromEntries(Object.entries(s.bankDetails || {}).map(([k, v]) => [k, String(v ?? '')])) },
});

export const supplierFormError = (f: SupplierForm): string | null => {
  if (!f.name.trim()) return 'Enter the supplier name';
  if (pinLooksWrong(f.kraPin)) return 'The KRA PIN should look like P051234567B';
  for (const [k, label] of [['paymentTermsDays', 'Credit days'], ['leadTimeDays', 'Delivers in']] as const) {
    const v = Number(f[k] || 0);
    if (!Number.isFinite(v) || v < 0 || v > 365) return `${label} must be between 0 and 365`;
  }
  return null;
};

/** Body for POST /inventory/suppliers and PUT /inventory/suppliers/:id. */
export const supplierBody = (f: SupplierForm) => ({
  name: f.name.trim(), contactName: f.contactName.trim(), phone: f.phone.trim(), email: f.email.trim(),
  kraPin: f.kraPin.trim().toUpperCase(), address: f.address.trim(), city: f.city.trim(), notes: f.notes.trim(),
  paymentTermsDays: Number(f.paymentTermsDays) || 0,
  leadTimeDays: Number(f.leadTimeDays) || 0,
  bankDetails: Object.fromEntries(Object.entries(f.bankDetails).map(([k, v]) => [k, String(v || '').trim()])) as BankDetails,
});

export const termsText = (days: unknown): string => (Number(days) > 0 ? `${Number(days)} days credit` : 'Pay on delivery');

export const payToText = (b?: Partial<BankDetails> | null): string =>
  b?.bankName ? `${b.bankName}${b.accountNumber ? ` · ${b.accountNumber}` : ''}` : b?.mobileNumber ? `M-Pesa ${b.mobileNumber}` : '';

// ─── Purchase orders: create / edit ────────────────────────────────────────────

export const PO_EDITABLE = ['draft', 'sent'];
export const canEditPO = (status: string) => PO_EDITABLE.includes(status);

/** vat: switched on per line; null = not decided yet (a Low Stock line) → the product's own rate decides. */
export type PoFormLine = { product: string; qty: string; unitCost: string; vat: boolean | null; vatRate: string };
export type PoForm = {
  supplier: string; location: string; orderDate: string; expectedDate: string; notes: string; vatMode: PoVatMode; lines: PoFormLine[];
};

export const emptyPoLine = (): PoFormLine => ({ product: '', qty: '', unitCost: '', vat: false, vatRate: String(DEFAULT_VAT_RATE) });
/** A line's VAT from its product: on when the product carries VAT; the rate starts at its rate (16% when none set). */
/** A Low Stock line: the product's VAT when the row carries it, else decided on the form. */
const lowLineVat = (r: unknown): Pick<PoFormLine, 'vat' | 'vatRate'> => (r === undefined || r === null ? { vat: null, vatRate: '' } : poLineVatFrom(r));
export const poLineVatFrom = (productRate: unknown): Pick<PoFormLine, 'vat' | 'vatRate'> => {
  const r = Number(productRate ?? 0) || 0;
  return { vat: r > 0, vatRate: String(r > 0 ? r : DEFAULT_VAT_RATE) };
};

/** The expected date their usual delivery time gives ('' when they have none). */
export const expectedFromLead = (orderDate: string, leadDays: unknown): string =>
  Number(leadDays) > 0 && orderDate ? addDays(orderDate, Number(leadDays)) : '';

export const poFormFromOrder = (po: PurchaseOrder): PoForm => ({
  supplier: idOf(po.supplier),
  location: idOf(po.location),
  orderDate: isoDay(po.orderDate),
  expectedDate: isoDay(po.expectedDate),
  notes: po.notes || '',
  vatMode: po.vatMode === 'inclusive' ? 'inclusive' : 'exclusive',
  lines: (po.lines ?? []).map(l => {
    const on = po.vatMode !== 'none' && Number(l.vatRate) > 0;
    return { product: idOf(l.product), qty: String(l.qtyOrdered), unitCost: String(l.unitCost ?? ''), vat: on, vatRate: String(on ? Number(l.vatRate) : DEFAULT_VAT_RATE) };
  }),
});

/** Lines that count: anything with a product or a quantity typed. */
export const poFilledLines = (lines: PoFormLine[]) => lines.filter(l => l.product || l.qty);

/** A line's VAT as shown: its own switch, or (undecided) the product's. */
export const poLineVat = (l: PoFormLine, productRate?: unknown): Pick<PoFormLine, 'vat' | 'vatRate'> =>
  (l.vat === null ? poLineVatFrom(productRate) : { vat: l.vat, vatRate: l.vatRate });
/** A line's VAT rate: 0 when switched off. */
export const poLineRate = (l: PoFormLine, productRate?: unknown): number => {
  const v = poLineVat(l, productRate);
  return v.vat ? Number(v.vatRate) || 0 : 0;
};
/** How the order is saved: the chosen excl./incl. once any line has VAT, otherwise 'none'. */
export const poEffectiveMode = (f: Pick<PoForm, 'vatMode' | 'lines'>, productRate: (id: string) => unknown = () => undefined): PoVatMode =>
  (poFilledLines(f.lines).some(l => poLineVat(l, productRate(l.product)).vat) ? (f.vatMode === 'inclusive' ? 'inclusive' : 'exclusive') : 'none');

/** Items, units and money (before VAT / VAT / total incl. VAT). productRate gives a product's own VAT rate. */
export const poTotals = (lines: PoFormLine[], chosen: PoVatMode = 'exclusive', productRate: (id: string) => unknown = () => 0) => {
  const filled = poFilledLines(lines);
  const mode = poEffectiveMode({ vatMode: chosen, lines }, productRate);
  const sums = lines.reduce((s, l) => {
    const m = poLineMoney(l.qty || 0, l.unitCost || 0, poLineRate(l, productRate(l.product)), mode);
    return { net: s.net + m.net, vat: s.vat + m.vat, gross: s.gross + m.gross };
  }, { net: 0, vat: 0, gross: 0 });
  return {
    items: filled.length,
    units: round3(filled.reduce((s, l) => s + Number(l.qty || 0), 0)),
    net: round2(sums.net), vat: round2(sums.vat), total: round2(sums.gross),
  };
};

export const poFormError = (f: PoForm, productRate: (id: string) => unknown = () => undefined): string | null => {
  const filled = poFilledLines(f.lines);
  if (!f.supplier) return 'Pick the supplier';
  if (!f.location) return 'Pick where it is delivered';
  if (!filled.length) return 'Add at least one item';
  if (!filled.every(l => l.product && Number(l.qty) > 0)) return 'Each line needs a product and a quantity above zero';
  if (filled.some(l => Number(l.unitCost || 0) < 0)) return 'Unit cost cannot be negative';
  if (filled.some(l => { const v = poLineVat(l, productRate(l.product)); return v.vat && !(v.vatRate !== '' && Number(v.vatRate) > 0 && Number(v.vatRate) <= 100); })) {
    return 'Enter a VAT % between 0 and 100 on each line with VAT, or switch it off';
  }
  if (new Set(filled.map(l => l.product)).size !== filled.length) return 'A product is listed twice: combine the quantities';
  if (f.expectedDate && f.orderDate && f.expectedDate < f.orderDate) return "Delivery can't be before the order date";
  return null;
};

/** Body for POST /inventory/purchase-orders (new, saved as a draft) and PUT /inventory/purchase-orders/:id. */
export const poBody = (f: PoForm, isEdit: boolean, productRate: (id: string) => unknown = () => undefined) => ({
  supplier: f.supplier,
  location: f.location,
  orderDate: f.orderDate || undefined,
  // editing: a cleared date is sent as null so the server clears it too
  expectedDate: f.expectedDate || (isEdit ? null : undefined),
  notes: f.notes.trim(),
  vatMode: poEffectiveMode(f, productRate),
  lines: poFilledLines(f.lines).map(l => ({
    product: l.product, qtyOrdered: Number(l.qty), unitCost: Number(l.unitCost || 0), vatRate: poLineRate(l, productRate(l.product)),
  })),
});

// ─── Low stock → purchase order ────────────────────────────────────────────────

/**
 * Low Stock's suggested order (same rule as the web): the product's own reorder quantity when set (never less than the
 * shortfall), otherwise enough to bring stock up to twice the reorder level. Always at least 1.
 */
export const suggestQty = (i: Pick<LowStockRow, 'product' | 'balance' | 'reorderLevel' | 'deficit'>): number => {
  const own = Number(i.product?.reorderQty || 0);
  if (own > 0) return Math.max(Math.ceil(own), Math.ceil(i.deficit || 0), 1);
  return Math.max(Math.ceil(Number(i.reorderLevel) * 2 - Number(i.balance)), Math.ceil(i.deficit || 0), 1);
};

/** PO lines for these low items; the supplier too when they all come from the same preferred supplier. */
export const lowStockOrder = (items: LowStockRow[]): { supplier: string; lines: PoFormLine[] } => {
  const ids = [...new Set(items.map(i => idOf(i.product?.preferredSupplier)))];
  return {
    supplier: ids.length === 1 && ids[0] ? ids[0] : '',
    lines: items.map(i => ({ product: String(i.product._id), qty: String(suggestQty(i)), unitCost: String(Number(i.product.costPrice || 0)), ...lowLineVat(i.product.vatRate) })),
  };
};

/** "+ Add this supplier's low stock": low items whose preferred supplier is this one and that aren't on the order yet. */
export const supplierLowLines = (items: LowStockRow[], supplierId: string, have: string[]): PoFormLine[] => {
  const on = new Set(have.filter(Boolean));
  return items
    .filter(i => idOf(i.product?.preferredSupplier) === supplierId && !on.has(String(i.product._id)))
    .map(i => ({ product: String(i.product._id), qty: String(suggestQty(i)), unitCost: String(i.product.costPrice ?? ''), ...lowLineVat(i.product.vatRate) }));
};

// Low Stock hands its lines to the new-order screen in memory (route params are strings only).
let pendingPo: { supplier: string; lines: PoFormLine[] } | null = null;
export const setPoDraft = (d: { supplier: string; lines: PoFormLine[] }) => { pendingPo = d; };
/** The waiting draft, once: a second read gets null. */
export const takePoDraft = () => { const d = pendingPo; pendingPo = null; return d; };

// ─── Stock entries (count corrections, write-offs, opening stock, returns) ─────

export const ENTRY_TYPES = {
  adjustment: { label: 'Count correction', hint: 'The shelf count differs from the system. Enter the count, or the change (+ / -).' },
  writeoff:   { label: 'Write-off',        hint: 'Damaged, expired or lost stock. Taken out at the average cost.' },
  opening:    { label: 'Opening stock',    hint: 'Stock on hand when you start using Milik for this product or location.' },
  return:     { label: 'Customer return',  hint: 'Goods a customer brought back, added back to stock.' },
} as const;
export type EntryType = keyof typeof ENTRY_TYPES;
export const ENTRY_TYPE_KEYS = Object.keys(ENTRY_TYPES) as EntryType[];
/** inv-stock right each type needs (the server checks writeoff separately). */
export const entryRight = (t: EntryType): 'writeoff' | 'adjust' => (t === 'writeoff' ? 'writeoff' : 'adjust');

/**
 * serials: a serial product's units on the line (their number is the quantity). serialDir: for a count correction of a serial
 * product, whether the units were found (in) or are missing (out); a write-off is always out, opening / return always in.
 */
export type EntryLine = {
  product: string; counted: string; qty: string; unitCost: string; batch: string; expiryDate: string;
  serials?: string[]; serialDir?: 'in' | 'out';
};
export const emptyEntryLine = (): EntryLine => ({ product: '', counted: '', qty: '', unitCost: '', batch: '', expiryDate: '', serials: [], serialDir: 'in' });

/** Which way a serial product's units move on this entry. */
export const entrySerialDir = (type: EntryType, l: Pick<EntryLine, 'serialDir'>): 'in' | 'out' =>
  type === 'writeoff' ? 'out' : type === 'adjustment' ? (l.serialDir === 'out' ? 'out' : 'in') : 'in';
/** The qty text a serial line gets from its units: "-2" for units going out on a count correction. */
export const entrySerialQty = (type: EntryType, dir: 'in' | 'out', count: number): string =>
  !count ? '' : type === 'adjustment' && dir === 'out' ? String(-count) : String(count);

/** Signed change a line makes: a write-off always takes stock out. */
export const entryChange = (type: EntryType, qty: string): number => {
  const n = Number(qty || 0);
  if (!Number.isFinite(n)) return 0;
  return type === 'writeoff' ? -Math.abs(n) : n;
};

/** Only lines with a product and a quantity post; blank lines are skipped. */
export const entryLinesToPost = (type: EntryType, lines: EntryLine[]) =>
  lines.filter(l => l.product && entryChange(type, l.qty) !== 0);

type ProductLookup = Map<string, Pick<Product, '_id' | 'name' | 'costPrice' | 'trackBatches'> & Partial<Pick<Product, 'serialized' | 'trackStock'>>>;

export type StockEntryForm = { type: EntryType; location: string; reference: string; notes: string; lines: EntryLine[] };

/**
 * Same checks as the web form. `onHand` is what each product holds at the location now (null while unknown).
 */
export const stockEntryFormError = (f: StockEntryForm, products: ProductLookup, onHand: Map<string, number> | null): string | null => {
  const posting = entryLinesToPost(f.type, f.lines);
  if (!f.location) return 'Pick the location';
  if (!posting.length) return f.type === 'adjustment' ? 'Enter a count or a change on at least one line' : 'Enter a quantity on at least one line';
  if ((f.type === 'opening' || f.type === 'return') && posting.some(l => Number(l.qty) < 0)) return 'Enter positive quantities';
  if (!f.notes.trim()) return 'Enter the reason';
  const keys = posting.map(l => `${l.product}|${l.batch.trim()}`);
  if (new Set(keys).size !== keys.length) return 'A product is listed twice: combine the quantities';
  for (const l of posting) {
    const p = products.get(l.product);
    if (p?.trackBatches && f.type === 'opening' && !l.batch.trim()) return `${p.name}: enter the batch number`;
    if (isSerialProduct(p)) {
      const bad = serialCountProblem(p!.name, entryChange(f.type, l.qty), l.serials);
      if (bad) return bad;
    }
    if (l.unitCost !== '' && !(Number(l.unitCost) >= 0)) return 'Unit cost cannot be negative';
    const bal = onHand ? onHand.get(l.product) ?? 0 : null;
    const c = entryChange(f.type, l.qty);
    if (bal !== null && c < 0 && bal + c < -1e-9) return `${p?.name || 'A product'}: only ${fmtQty(bal)} on hand here`;
  }
  return null;
};

/** Body for POST /inventory/stock-movements with many lines (all or nothing on the server). */
export const manualEntryBody = (f: StockEntryForm, products: ProductLookup) => ({
  location: f.location,
  type: f.type,
  reference: f.reference.trim() || undefined,
  notes: f.notes.trim(),
  lines: entryLinesToPost(f.type, f.lines).map(l => {
    const c = entryChange(f.type, l.qty);
    const batched = products.get(l.product)?.trackBatches === true;
    const serial = isSerialProduct(products.get(l.product));
    return {
      product: l.product,
      qty: c,
      // blank = the product's current average cost (stock going out always uses it)
      unitCost: c > 0 && l.unitCost !== '' ? Number(l.unitCost) : undefined,
      ...(batched && l.batch.trim() ? { batch: l.batch.trim(), expiryDate: c > 0 && l.expiryDate ? l.expiryDate : undefined } : {}),
      // serial-tracked: the units coming in / going out (exactly |qty| of them)
      ...(serial ? { serials: cleanSerials(l.serials ?? []) } : {}),
    };
  }),
});

/** Units and value in / out for the entry (stock going out is valued at the average cost). */
export const entryTotals = (f: Pick<StockEntryForm, 'type' | 'lines'>, products: ProductLookup) =>
  entryLinesToPost(f.type, f.lines).reduce((t, l) => {
    const c = entryChange(f.type, l.qty);
    const p = products.get(l.product);
    const cost = c > 0 && l.unitCost !== '' ? Number(l.unitCost) : Number(p?.costPrice || 0);
    if (c > 0) { t.inQty += c; t.inValue += c * cost; } else { t.outQty += -c; t.outValue += -c * cost; }
    return t;
  }, { inQty: 0, inValue: 0, outQty: 0, outValue: 0 });

// ─── Stock takes (full physical count) ─────────────────────────────────────────

export type TakeLine = {
  _id?: string; product: string; productName: string; sku?: string; barcode?: string; unitOfMeasure?: string;
  expectedQty: number; countedQty: number | null; unitCost: number;
  /** while counting: on hand right now (what posting measures the count against) */
  currentQty?: number;
  expectedAtPost?: number | null; variance?: number | null; varianceValue?: number | null; notes?: string;
  /** serial-tracked: the units scanned on the shelf (their number is the count) */
  countedSerials?: string[];
};

export type StockTake = {
  _id: string; takeNumber: string; status: 'counting' | 'posted' | 'cancelled' | string;
  location?: { _id?: string; name?: string } | null; category?: { _id?: string; name?: string } | null;
  uncountedRule?: 'skip' | 'zero'; lines?: TakeLine[];
  lineCount?: number; countedCount?: number; adjustedCount?: number; varianceValue?: number;
  startedAt?: string; postedAt?: string | null; notes?: string;
  createdBy?: UserRef | null; postedBy?: UserRef | null;
};

export const TAKE_STATUS: Record<string, ToneCfg> = {
  counting:  toneCfg('warning', 'Counting'),
  posted:    toneCfg('success', 'Posted'),
  cancelled: toneCfg('neutral', 'Cancelled'),
};
export const TAKE_FILTERS: { key: string; label: string }[] = [
  { key: '', label: 'All' }, { key: 'counting', label: 'Counting' }, { key: 'posted', label: 'Posted' }, { key: 'cancelled', label: 'Cancelled' },
];

export const isCounted = (v: unknown): boolean => v !== null && v !== undefined && v !== '';

/** Body for POST /inventory/stock-takes. */
export const createTakeBody = (f: { location: string; category: string; uncountedZero: boolean; notes: string }) => ({
  location: f.location,
  category: f.category || undefined,
  uncountedRule: f.uncountedZero ? 'zero' as const : 'skip' as const,
  notes: f.notes.trim(),
});

/** Counts typed on the phone, keyed by product id ('' = not counted), from what the server holds. */
export const takeCountsOf = (lines: TakeLine[]): Record<string, string> =>
  Object.fromEntries(lines.map(l => [String(l.product), isCounted(l.countedQty) ? String(l.countedQty) : '']));

/** Units scanned so far on each serial line, keyed by product id. */
export const takeSerialsOf = (lines: TakeLine[]): Record<string, string[]> =>
  Object.fromEntries(lines.filter(l => Array.isArray(l.countedSerials)).map(l => [String(l.product), [...(l.countedSerials ?? [])]]));

/**
 * Body for PATCH /inventory/stock-takes/:id/counts: only what changed since the last save (null = cleared). Serial products
 * go in `serials` instead (the scanned units are the count); their typed count is never sent.
 */
export const takeCountsBody = (
  counts: Record<string, string>, saved: Record<string, string>,
  serials: Record<string, string[]> = {}, savedSerials: Record<string, string[]> = {},
) => {
  const out: Record<string, number | null> = {};
  for (const [pid, v] of Object.entries(counts)) {
    if (pid in serials) continue;
    if ((saved[pid] ?? '') !== v) out[pid] = isCounted(v) ? Number(v) : null;
  }
  const sOut: Record<string, string[]> = {};
  for (const [pid, list] of Object.entries(serials)) {
    if ((savedSerials[pid] ?? []).join('|') !== list.join('|')) sOut[pid] = cleanSerials(list);
  }
  return Object.keys(sOut).length ? { counts: out, serials: sOut } : { counts: out };
};
/** Changes waiting to be saved. */
export const takeDirty = (b: ReturnType<typeof takeCountsBody>): boolean =>
  Object.keys(b.counts).length > 0 || Object.keys(b.serials ?? {}).length > 0;

/** Review figures against on hand now, both ways (uncounted left alone / uncounted set to zero), as on the web. */
export const takeFigures = (lines: TakeLine[], counts: Record<string, string>) => {
  const mk = () => ({ changed: 0, unitsUp: 0, unitsDown: 0, valueUp: 0, valueDown: 0 });
  const skip = mk();
  const withZero = mk();
  let counted = 0;
  for (const l of lines) {
    const expected = Number(l.currentQty ?? l.expectedQty ?? 0);
    const v = counts[String(l.product)];
    const has = isCounted(v);
    if (has) counted += 1;
    for (const [f, c] of [[skip, has ? Number(v) : null], [withZero, has ? Number(v) : 0]] as const) {
      if (c === null) continue;
      const d = round3(c - expected);
      if (!d) continue;
      const val = Math.abs(d) * Number(l.unitCost || 0);
      f.changed += 1;
      if (d > 0) { f.unitsUp += d; f.valueUp += val; } else { f.unitsDown -= d; f.valueDown += val; }
    }
  }
  return { lines: lines.length, counted, skip, withZero };
};

// ─── Stock transfers ───────────────────────────────────────────────────────────

export type TransferLine = {
  _id: string; product?: { _id?: string; name?: string; sku?: string; unitOfMeasure?: string } | null;
  qtyDispatched: number; qtyReceived: number; unitCost: number; notes?: string;
  /** serial-tracked: the units sent, and those that have arrived */
  serials?: string[]; serialsReceived?: string[];
  batches?: { batchNumber: string; expiryDate?: string | null; qty: number; qtyReceived: number }[];
};
export type StockTransfer = {
  _id: string; transferNumber: string; status: 'draft' | 'in_transit' | 'partially_received' | 'received' | 'cancelled' | string;
  fromLocation?: { _id?: string; name?: string } | null; toLocation?: { _id?: string; name?: string } | null;
  lines?: TransferLine[]; notes?: string; createdAt?: string;
  dispatchedAt?: string | null; receivedAt?: string | null;
  dispatchedBy?: UserRef | null; receivedBy?: UserRef | null; createdBy?: UserRef | null;
};

export const TRANSFER_STATUS: Record<string, ToneCfg> = {
  draft:              toneCfg('neutral', 'Draft'),
  in_transit:         toneCfg('info',    'In transit'),
  partially_received: toneCfg('warning', 'Part received'),
  received:           toneCfg('success', 'Received'),
  cancelled:          toneCfg('neutral', 'Cancelled'),
};
export const TRANSFER_FILTERS: { key: string; label: string }[] = [
  { key: '', label: 'All' }, { key: 'draft', label: 'Draft' }, { key: 'in_transit', label: 'In transit' },
  { key: 'partially_received', label: 'Part received' }, { key: 'received', label: 'Received' }, { key: 'cancelled', label: 'Cancelled' },
];

export const canEditTransfer     = (s: string) => s === 'draft';
export const canDispatchTransfer = (s: string) => s === 'draft';
export const canReceiveTransfer  = (s: string) => s === 'in_transit' || s === 'partially_received';
export const canCancelTransfer   = (s: string) => ['draft', 'in_transit', 'partially_received'].includes(s);

export const transferPending = (l: Pick<TransferLine, 'qtyDispatched' | 'qtyReceived'>): number =>
  Math.max(0, round3(Number(l.qtyDispatched || 0) - Number(l.qtyReceived || 0)));

/** Value at the cost it left at (0 for a draft: the cost is set at dispatch). */
export const transferValue = (t: Pick<StockTransfer, 'lines'>): number =>
  round2((t.lines ?? []).reduce((s, l) => s + Number(l.qtyDispatched || 0) * Number(l.unitCost || 0), 0));

export type TransferFormLine = { product: string; qty: string; serials?: string[] };

/** A serial transfer line's units still on the way. */
export const transferSerialsPending = (l: Pick<TransferLine, 'serials' | 'serialsReceived'>): string[] => {
  const got = new Set(l.serialsReceived ?? []);
  return (l.serials ?? []).filter(x => !got.has(x));
};
export type TransferForm = { fromLocation: string; toLocation: string; notes: string; lines: TransferFormLine[] };

export const transferFormFrom = (t: StockTransfer): TransferForm => ({
  fromLocation: idOf(t.fromLocation), toLocation: idOf(t.toLocation), notes: t.notes || '',
  lines: (t.lines ?? []).map(l => ({ product: idOf(l.product), qty: String(l.qtyDispatched), ...(l.serials?.length ? { serials: [...l.serials] } : {}) })),
});

export const transferFormError = (f: TransferForm, products?: Map<string, Pick<Product, 'name' | 'serialized' | 'trackStock'>>): string | null => {
  const lines = f.lines.filter(l => l.product || l.qty);
  if (!f.fromLocation || !f.toLocation) return 'Pick both locations';
  if (f.fromLocation === f.toLocation) return 'From and To must be different locations';
  if (!lines.length) return 'Add at least one item';
  if (!lines.every(l => l.product && Number(l.qty) > 0)) return 'Each line needs a product and a quantity above zero';
  if (new Set(lines.map(l => l.product)).size !== lines.length) return 'A product is listed twice: combine the quantities';
  for (const l of lines) {
    const p = products?.get(l.product);
    if (isSerialProduct(p)) { const bad = serialCountProblem(p!.name, Number(l.qty), l.serials); if (bad) return bad; }
  }
  return null;
};

/** Body for POST /inventory/transfers (saved as a draft) and PUT /inventory/transfers/:id. */
export const transferBody = (f: TransferForm) => ({
  fromLocation: f.fromLocation,
  toLocation: f.toLocation,
  notes: f.notes.trim(),
  lines: f.lines.filter(l => l.product || l.qty).map(l => ({
    product: l.product, qtyDispatched: Number(l.qty),
    // serial-tracked: the units picked to send (checked again at dispatch)
    ...(l.serials && l.serials.length ? { serials: cleanSerials(l.serials) } : {}),
  })),
});

/** Body for POST /inventory/transfers/:id/receive. Lines with nothing to receive are dropped. */
export const transferReceiveBody = (rows: { lineId: string; qty: number; serials?: string[] }[]) => ({
  lines: rows.filter(r => r.qty > 0).map(r => ({
    lineId: r.lineId, qtyReceived: r.qty,
    // serial-tracked: which units arrived (left out = the next ones on the list)
    ...(r.serials && r.serials.length ? { serials: cleanSerials(r.serials) } : {}),
  })),
});

// ─── Stock valuation ───────────────────────────────────────────────────────────

export type ValuationRow = {
  location: { _id: string | null; name: string };
  product: { _id: string; name: string; sku?: string; unitOfMeasure?: string };
  balance: number; unitCost: number; totalValue: number; inTransit?: boolean; transfers?: string[];
};

/** Rows grouped by location (the server sorts by location then product; "In transit" comes last). */
export const valuationGroups = (rows: ValuationRow[]) => {
  const groups: { key: string; name: string; inTransit: boolean; rows: ValuationRow[]; total: number }[] = [];
  const byKey = new Map<string, (typeof groups)[number]>();
  for (const r of rows) {
    const key = r.inTransit ? 'transit' : String(r.location?._id ?? r.location?.name ?? '');
    let g = byKey.get(key);
    if (!g) { g = { key, name: r.inTransit ? 'In transit' : r.location?.name || '—', inTransit: !!r.inTransit, rows: [], total: 0 }; byKey.set(key, g); groups.push(g); }
    g.rows.push(r);
    g.total = round2(g.total + Number(r.totalValue || 0));
  }
  return groups;
};

// ─── POS shifts (sessions) ─────────────────────────────────────────────────────

export type PosSession = {
  _id: string; sessionNumber?: string; status: 'open' | 'closed' | string;
  till?: { _id?: string; name?: string } | null; location?: { _id?: string; name?: string } | null;
  openedBy?: UserRef | null; closedBy?: UserRef | null; openedAt?: string; closedAt?: string | null;
  openingFloat?: number; closingFloat?: number; expectedCash?: number; cashVariance?: number;
  totalSales?: number; salesCount?: number; notes?: string;
};

export const SESSION_FILTERS: { key: string; label: string }[] = [
  { key: '', label: 'All' }, { key: 'open', label: 'Open' }, { key: 'closed', label: 'Closed' },
];

/** GET /pos/sessions/:id/x-read → summary. Blind: the shift is open and this user may not see the expected cash. */
export type XReadSummary = {
  blind?: boolean;
  openingFloat?: number; cashSales?: number; totalCashIn?: number; totalCashOut?: number; expectedCash?: number;
  mpesaSales?: number; cardSales?: number; creditSales?: number; otherSales?: Record<string, number>;
  totalSales?: number; totalRefunds?: number; refundCount?: number; cashRefunds?: number; netSales?: number;
  salesCount?: number; voidCount?: number; countedCash?: number; cashVariance?: number;
};
export type TillMovement = { _id: string; type: 'opening_float' | 'closing_float' | 'cash_in' | 'cash_out' | string; amount: number; reason?: string; reference?: string; createdAt?: string; createdBy?: UserRef | null };

export const TILL_MOVE_LABEL: Record<string, string> = {
  opening_float: 'Opening float', closing_float: 'Closing float', cash_in: 'Cash in', cash_out: 'Cash out',
};

/** "+120.00" / "-50.00" for a till difference. */
export const signedMoney = (n: unknown): string => {
  const v = round2(Number(n) || 0);
  const [int, dec] = Math.abs(v).toFixed(2).split('.');
  return `${v > 0 ? '+' : v < 0 ? '-' : ''}${int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${dec}`;
};

/** Short / over / balanced, for a closed shift's difference. */
export const varianceText = (n: unknown): string => {
  const v = round2(Number(n) || 0);
  return v < 0 ? 'short' : v > 0 ? 'over' : 'balanced';
};

// ─── POS returns ───────────────────────────────────────────────────────────────

export type PosReturn = {
  _id: string; returnNumber: string; receiptNumber?: string; sale?: string;
  location?: { _id?: string; name?: string } | null; session?: { _id?: string; sessionNumber?: string } | null;
  lines?: { _id?: string; productName?: string; sku?: string; qty: number; netAmount?: number; vatAmount?: number; lineTotal?: number; restock?: boolean;
    batches?: { batchNumber: string; expiryDate?: string | null; qty: number }[]; serials?: string[] }[];
  refunds?: { method: string; amount: number; ref?: string }[];
  totalNet?: number; totalVat?: number; totalRefund: number; reason?: string; customerName?: string; customerPhone?: string;
  createdBy?: UserRef | null; approvedBy?: UserRef | null; createdAt: string;
};

/** "2 × Milk 500ml, 1 × Bread" */
export const returnItemsText = (r: Pick<PosReturn, 'lines'>): string =>
  (r.lines ?? []).map(l => `${fmtQty(l.qty)} × ${l.productName || 'Item'}`).join(', ');

/** "Cash 200.00 + M-Pesa 150.00" */
export const refundText = (r: Pick<PosReturn, 'refunds'>): string =>
  (r.refunds ?? []).filter(x => Number(x.amount) > 0).map(x => `${payLabel(x.method)} ${round2(x.amount).toFixed(2)}`).join(' + ');

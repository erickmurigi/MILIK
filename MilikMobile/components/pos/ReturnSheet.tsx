// Take goods back against a receipt and refund the customer (web ReturnModal.jsx + FindSaleModal).
// Step 1: find the receipt (this shift's latest sales, or search by receipt no. / phone / name).
// Step 2: how many of each line come back, back on the shelf or damaged, how the money goes back, the reason.
import { ReactNode, useEffect, useMemo, useState } from 'react';
import { View, Text, Pressable, TextInput, ActivityIndicator, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import PosSheet, { Chip, MoneyRow } from './PosSheet';
import { Button, Notice, TextField, theme, tones, milikAlert } from '../milik';
import { SerialTicks } from '../milik/serialSheet';
import { posApi } from '../../services/posApi';
import {
  defaultRefunds, kes, methodLabel, returnBody, returnLines, returnProblem, returnTotal, saleHasReturnable, idOf, nameOfRef,
  type PayMethod, type PosSession, type RefundLine, type SaleDoc,
} from '../../utils/pos';
import { r2 } from '../../utils/posPricing';
import { fmtQty, invError } from '../../utils/inventory';
import { fmtDateTime } from '../../utils/pmsFormat';

const { color, radius, space } = theme;
type ReturnBody = ReturnType<typeof returnBody>;

export default function ReturnSheet({ visible, sessionId, startSaleId, methods, onClose, onDone, send, overlay }: {
  visible: boolean; sessionId: string; startSaleId?: string | null; methods: PayMethod[];
  onClose: () => void; onDone: (returnNumber: string, total: number) => void;
  /** sends POST /pos/returns with the cashier token, asking a manager when the server needs one */
  send: (body: ReturnBody, reason: string) => Promise<{ returnNumber?: string } | null>;
  overlay?: ReactNode;
}) {
  // Mounted only while open (the parent renders it conditionally), so every opening starts clean.
  const [saleId, setSaleIdState] = useState<string | null>(startSaleId || null);
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  // the receipt list, tagged with what it was asked for (still loading while the tag is behind)
  const listKey = `${sessionId}|${term}`;
  const [found, setFound] = useState<{ key: string; rows: SaleDoc[]; error: string }>({ key: '', rows: [], error: '' });
  const finding = found.key !== listKey;
  const rows = finding ? [] : found.rows;
  const findError = finding ? '' : found.error;

  const [loaded, setLoaded] = useState<{ id: string; sale: SaleDoc } | null>(null);
  const sale = loaded && loaded.id === saleId ? loaded.sale : null;
  const [qty, setQty] = useState<Record<string, string>>({});
  // serial lines: which units come back (their number is the quantity)
  const [picks, setPicks] = useState<Record<string, string[]>>({});
  const [damaged, setDamaged] = useState<Record<string, boolean>>({});
  const [refunds, setRefunds] = useState<RefundLine[] | null>(null);
  const [tills, setTills] = useState<PosSession[]>([]);
  const [till, setTill] = useState(sessionId);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  // picking another receipt starts its form afresh
  const setSaleId = (id: string | null) => {
    setSaleIdState(id); setQty({}); setPicks({}); setDamaged({}); setRefunds(null); setReason(''); setTill(sessionId);
  };

  useEffect(() => {
    if (saleId) return undefined;
    let alive = true;
    posApi.listSales(term ? { search: term, status: 'completed', limit: 15 } : { session: sessionId, status: 'completed', limit: 15 })
      .then((r) => { if (alive) setFound({ key: listKey, rows: r, error: '' }); })
      .catch((e) => {
        if (alive) setFound({ key: listKey, rows: [], error: e?.response?.status === 403 ? 'You don’t have access to look up past sales. Ask a manager.' : invError(e, 'Could not load the sales.') });
      });
    return () => { alive = false; };
  }, [saleId, term, sessionId, listKey]);

  // the chosen sale
  useEffect(() => {
    if (!saleId) return undefined;
    let alive = true;
    posApi.getSale(saleId).then((s) => { if (alive) setLoaded({ id: saleId, sale: s }); })
      .catch((e) => { if (alive) { milikAlert('Not found', invError(e, 'Could not open that sale.')); setSaleIdState(null); } });
    return () => { alive = false; };
  }, [saleId]);
  // the open tills a cash refund can come out of
  useEffect(() => {
    let alive = true;
    posApi.openSessions().then((t) => { if (alive) setTills(t); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const lines = useMemo(() => returnLines(sale, qty, picks), [sale, qty, picks]);
  const total = returnTotal(lines);
  const payLines = refunds ?? (sale ? defaultRefunds(sale, total) : []);
  const paid = r2(payLines.reduce((s, p) => s + Number(p.amount || 0), 0));
  const needsTill = payLines.some((p) => p.method === 'cash' && Number(p.amount) > 0);
  const chosenTill = till || (tills.length === 1 ? tills[0]._id : '');
  const setPay = (i: number, patch: Partial<RefundLine>) => setRefunds(payLines.map((p, j) => (j === i ? { ...p, ...patch } : p)));

  const submit = async () => {
    if (!sale) return;
    const problem = returnProblem({ lines, reason, refunds: payLines, total, needsTill, till: chosenTill });
    if (problem) { milikAlert('Check the return', problem); return; }
    setBusy(true);
    try {
      const body = returnBody({ saleId: sale._id, lines, damaged, refunds: payLines, session: chosenTill, reason });
      const ret = await send(body, `Refund ${kes(total)} on ${sale.receiptNumber}`);
      if (ret) onDone(ret.returnNumber || 'Return', total);
    } catch (e) {
      milikAlert('Not saved', invError(e, 'Could not save the return.'));
    } finally {
      setBusy(false);
    }
  };

  if (!saleId) {
    return (
      <PosSheet visible={visible} title="Return items — find the receipt" onClose={onClose} tall overlay={overlay}>
        <View style={s.findRow}>
          <TextField value={q} onChangeText={setQ} placeholder="Receipt no., phone or name" returnKeyType="search"
            onSubmitEditing={() => setTerm(q.trim())} containerStyle={{ flex: 1 }} autoCapitalize="characters" />
          <Button title="Find" onPress={() => setTerm(q.trim())} />
        </View>
        <Text style={theme.type.overline}>{term ? `Matches for "${term}"` : "This shift's latest sales"}</Text>
        {finding ? <ActivityIndicator color={color.primary} style={{ marginVertical: space.xl }} />
          : findError ? <Notice tone="warning" text={findError} />
          : !rows.length ? <Text style={s.empty}>{term ? 'No completed sale matches.' : 'No sales yet on this shift — search for the receipt.'}</Text>
          : (
            <View style={s.box}>
              {rows.map((r, i) => {
                const left = saleHasReturnable(r);
                return (
                  <Pressable key={r._id} disabled={!left} onPress={() => setSaleId(r._id)}
                    style={({ pressed }) => [s.saleRow, i > 0 && s.sep, pressed && { backgroundColor: color.pressed }, !left && { opacity: 0.5 }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.saleNo}>{r.receiptNumber}</Text>
                      <Text style={s.saleSub} numberOfLines={1}>
                        {fmtDateTime(r.createdAt)} · {r.customerName || 'Walk-in'}{r.customerPhone ? ` · ${r.customerPhone}` : ''} · {r.lines?.length || 0} item(s)
                      </Text>
                    </View>
                    <Text style={s.saleAmt}>{left ? kes(r.grandTotal) : 'All returned'}</Text>
                  </Pressable>
                );
              })}
            </View>
          )}
      </PosSheet>
    );
  }

  return (
    <PosSheet
      visible={visible}
      title={`Return items${sale ? ` · ${sale.receiptNumber}` : ''}`}
      subtitle={sale ? `${sale.customerName || 'Walk-in'} · Paid ${(sale.payments || []).map((p) => `${methodLabel(p.method, methods)} ${kes(p.amount)}`).join(' + ')}` : undefined}
      onClose={onClose}
      tall
      overlay={overlay}
      footer={(
        <>
          {!startSaleId ? <Button title="Back" variant="outline" compact onPress={() => setSaleId(null)} disabled={busy} /> : null}
          <Button title={busy ? 'Saving…' : `Refund ${kes(total)}`} icon="arrow-undo" flex compact loading={busy} disabled={!sale || total <= 0} onPress={submit} />
        </>
      )}
    >
      {!sale ? <ActivityIndicator color={color.primary} style={{ marginVertical: space.xl }} /> : (
        <>
          {Number(sale.returnedTotal) > 0 ? <Notice tone="warning" text={`Already refunded ${kes(sale.returnedTotal)} on this receipt.`} /> : null}
          <View style={s.head}>
            <Text style={theme.type.overline}>ITEMS COMING BACK</Text>
            <Pressable onPress={() => {
              setQty(Object.fromEntries(lines.map((l) => [l._id, String(l.left)])));
              setPicks(Object.fromEntries(lines.filter((l) => l.available.length).map((l) => [l._id, l.available])));
            }} hitSlop={6}>
              <Text style={s.link}>Return everything</Text>
            </Pressable>
          </View>
          <View style={s.box}>
            {lines.map((l, i) => (
              <View key={l._id} style={[s.retLine, i > 0 && s.sep, l.left <= 0 && { opacity: 0.5 }]}>
                <View style={s.retTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.saleNo} numberOfLines={1}>{l.productName}</Text>
                    <Text style={s.saleSub}>Sold {fmtQty(l.qty)} · {l.left > 0 ? `can return ${fmtQty(l.left)}` : 'returned'}</Text>
                  </View>
                  <Text style={s.saleAmt}>{l.refund ? kes(l.refund.lineTotal) : ''}</Text>
                </View>
                {l.left > 0 && l.available.length ? (
                  <View style={{ gap: 6 }}>
                    <Text style={s.saleSub}>Tick the units coming back</Text>
                    <SerialTicks options={l.available} value={l.picked} onChange={(next) => setPicks((p) => ({ ...p, [l._id]: next }))} />
                    <View style={s.retBottom}>
                      <Chip label="Back on shelf" active={!damaged[l._id]} onPress={() => setDamaged((p) => ({ ...p, [l._id]: false }))} />
                      <Chip label="Damaged" active={!!damaged[l._id]} onPress={() => setDamaged((p) => ({ ...p, [l._id]: true }))} />
                    </View>
                  </View>
                ) : l.left > 0 ? (
                  <View style={s.retBottom}>
                    <TextInput style={s.qty} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={color.placeholder}
                      value={qty[l._id] ?? ''} onChangeText={(v) => setQty((p) => ({ ...p, [l._id]: v.replace(/[^\d.]/g, '') }))} accessibilityLabel="Quantity coming back" />
                    <Chip label="Back on shelf" active={!damaged[l._id]} onPress={() => setDamaged((p) => ({ ...p, [l._id]: false }))} />
                    <Chip label="Damaged" active={!!damaged[l._id]} onPress={() => setDamaged((p) => ({ ...p, [l._id]: true }))} />
                  </View>
                ) : null}
              </View>
            ))}
          </View>
          <MoneyRow label="Refund total" value={kes(total)} strong />

          <View style={s.head}>
            <Text style={theme.type.overline}>REFUND</Text>
            <Pressable onPress={() => setRefunds([...payLines, { method: 'cash', amount: '', ref: '' }])} hitSlop={6}><Text style={s.link}>+ Split</Text></Pressable>
          </View>
          {payLines.map((p, i) => (
            <View key={i} style={[s.box, { padding: space.sm, gap: space.sm }]}>
              <View style={s.chips}>
                {methods.map((m) => <Chip key={m.code} label={m.name} active={p.method === m.code} onPress={() => setPay(i, { method: m.code })} />)}
                {payLines.length > 1 ? (
                  <Pressable onPress={() => setRefunds(payLines.filter((_, j) => j !== i))} style={{ marginLeft: 'auto', padding: 4 }} accessibilityLabel="Remove">
                    <Ionicons name="close" size={18} color={tones.danger.fg} />
                  </Pressable>
                ) : null}
              </View>
              <View style={s.findRow}>
                <TextField prefix="KES" value={p.amount} onChangeText={(v) => setPay(i, { amount: v.replace(/[^\d.]/g, '') })} keyboardType="decimal-pad" containerStyle={{ flex: 1 }} />
                {p.method !== 'cash' && p.method !== 'credit' ? (
                  <TextField value={p.ref} onChangeText={(v) => setPay(i, { ref: v.toUpperCase() })} placeholder="Refund reference" autoCapitalize="characters" containerStyle={{ flex: 1 }} />
                ) : null}
              </View>
              {p.method === 'credit' ? <Text style={s.saleSub}>Taken off the customer’s account</Text> : null}
            </View>
          ))}
          {Math.abs(paid - total) > 0.009 && total > 0 ? (
            <Text style={[s.warn, { color: paid < total ? tones.warning.fg : tones.danger.fg }]}>
              {paid < total ? `${kes(total - paid)} still to refund` : `${kes(paid - total)} more than the refund`}
            </Text>
          ) : null}
          {needsTill ? (
            <View style={{ gap: 6 }}>
              <Text style={s.lbl}>Cash comes out of <Text style={{ color: tones.danger.fg }}>*</Text></Text>
              {tills.length ? (
                <View style={s.chips}>
                  {tills.map((t) => (
                    <Chip key={t._id} active={chosenTill === t._id} onPress={() => setTill(t._id)}
                      label={`${nameOfRef(t.till) || 'Till'} · ${t.sessionNumber || ''}${idOf(t._id) === sessionId ? ' (this till)' : ''}`} />
                  ))}
                </View>
              ) : <Text style={s.saleSub}>No till is open — open one first.</Text>}
            </View>
          ) : null}
          <TextField label="Reason" required value={reason} onChangeText={setReason} placeholder="e.g. Wrong size, expired, customer changed mind" />
        </>
      )}
    </PosSheet>
  );
}

const s = StyleSheet.create({
  findRow:   { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
  empty:     { fontSize: 13, color: color.textMuted, textAlign: 'center', paddingVertical: space.xl },
  box:       { borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, borderRadius: radius.md },
  saleRow:   { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm },
  sep:       { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  saleNo:    { fontSize: 13.5, fontWeight: '700', color: color.text },
  saleSub:   { fontSize: 11.5, color: color.textMuted, marginTop: 1 },
  saleAmt:   { fontSize: 13.5, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
  head:      { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  link:      { fontSize: 12.5, fontWeight: '700', color: color.primary },
  retLine:   { paddingHorizontal: space.md, paddingVertical: space.sm, gap: 6 },
  retTop:    { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  retBottom: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  qty:       { width: 64, height: 34, borderWidth: 1, borderColor: color.border, borderRadius: radius.sm, textAlign: 'center', fontSize: 14, color: color.text, paddingVertical: 0 },
  chips:     { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  warn:      { fontSize: 12, fontWeight: '700' },
  lbl:       { fontSize: 12.5, fontWeight: '700', color: color.text },
});

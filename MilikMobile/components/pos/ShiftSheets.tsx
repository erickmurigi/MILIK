// Shift money at the till (web POSTerminal modals): cash in / cash out with the other side in the books,
// the X-read (totals so far, hidden under blind close), and closing the shift with a note-and-coin count
// followed by the counted-vs-expected result.
// Each sheet is mounted only while open (the parent renders it conditionally), so every opening starts clean.
import { ReactNode, useEffect, useState } from 'react';
import { View, Text, TextInput, Pressable, ActivityIndicator, StyleSheet } from 'react-native';
import PosSheet, { Chip, MoneyRow } from './PosSheet';
import { Button, Notice, TextField, theme, tones, milikAlert } from '../milik';
import { posApi } from '../../services/posApi';
import {
  CASH_DIFF_REASONS, COINS, NOTES, cashCountTotal, kes, varianceLabel, type CashCount, type CloseStep, type XRead,
} from '../../utils/pos';
import { fmtDateTime } from '../../utils/pmsFormat';

const { color, radius, space } = theme;

/* ── Cash in / out ───────────────────────────────────────────────────────── */

export function CashMoveSheet({ visible, type, sessionNumber, tillName, onClose, onSave, overlay }: {
  visible: boolean; type: 'cash_in' | 'cash_out'; sessionNumber?: string; tillName?: string; onClose: () => void;
  onSave: (f: { amount: number; reason: string; account: string }) => Promise<boolean>; overlay?: ReactNode;
}) {
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [account, setAccount] = useState('');
  const [accounts, setAccounts] = useState<{ _id: string; code: string; name: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const isIn = type === 'cash_in';

  useEffect(() => {
    let alive = true;
    posApi.tillAccounts(type).then((a) => { if (alive) setAccounts(a); }).catch(() => { if (alive) setAccounts([]); });
    return () => { alive = false; };
  }, [type]);

  const save = async () => {
    setBusy(true);
    try { if (await onSave({ amount: Number(amount), reason, account })) onClose(); } finally { setBusy(false); }
  };

  return (
    <PosSheet
      visible={visible}
      title={`${isIn ? 'Cash in' : 'Cash out'} — #${sessionNumber || ''}`}
      subtitle={`${tillName || ''} · Cash ${isIn ? 'added to' : 'taken from'} the drawer outside of sales.`}
      onClose={onClose}
      overlay={overlay}
      footer={<Button title={busy ? 'Saving…' : isIn ? 'Record cash in' : 'Record cash out'} flex loading={busy} disabled={!(Number(amount) > 0)} onPress={save} />}
    >
      <TextField label="Amount" required prefix="KES" value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" autoFocus />
      <TextField label="Reason" value={reason} onChangeText={setReason} placeholder={isIn ? 'e.g. Petty cash top-up' : 'e.g. Supplier payment, banking'} />
      <View style={{ gap: 6 }}>
        <Text style={s.lbl}>{isIn ? 'Where the money came from' : 'Where the money went'}</Text>
        {accounts === null ? <ActivityIndicator color={color.primary} /> : (
          <View style={s.box}>
            {[{ _id: '', code: '', name: 'Office safe / other cash — no book entry' }, ...accounts].map((a, i) => (
              <Pressable key={a._id || 'none'} onPress={() => setAccount(a._id)} style={({ pressed }) => [s.acc, i > 0 && s.sep, pressed && { backgroundColor: color.pressed }]}>
                <View style={[s.radio, account === a._id && s.radioOn]} />
                <Text style={s.accTxt} numberOfLines={1}>{a.code ? `${a.code} · ${a.name}` : a.name}</Text>
              </Pressable>
            ))}
          </View>
        )}
        <Text style={s.hint}>{isIn ? "e.g. the bank account it was drawn from, or the owner's capital." : 'e.g. the bank account it was banked in, or the expense it paid.'}</Text>
      </View>
    </PosSheet>
  );
}

/* ── X-read ──────────────────────────────────────────────────────────────── */

export function XReadSheet({ visible, sessionId, onClose }: { visible: boolean; sessionId: string; onClose: () => void }) {
  const [data, setData] = useState<XRead | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'failed'>('loading');
  useEffect(() => {
    let alive = true;
    posApi.xRead(sessionId).then((d) => { if (alive) { setData(d); setState('ok'); } }).catch(() => { if (alive) setState('failed'); });
    return () => { alive = false; };
  }, [sessionId]);
  const sm = data?.summary;
  return (
    <PosSheet visible={visible} title={`X-Read — ${data?.session?.sessionNumber || ''}`} subtitle="Shift totals so far, without closing" onClose={onClose} tall>
      {state === 'loading' ? <ActivityIndicator color={color.primary} style={{ marginVertical: space.xl }} />
        : state === 'failed' || !sm ? <Notice tone="danger" text="Failed to load X-Read data." />
        : (
          <>
            <Text style={s.hint}>Opened {fmtDateTime(data!.session.openedAt)}</Text>
            {sm.blind ? (
              <View style={{ gap: space.sm }}>
                <Notice tone="warning" text="Blind close is on: takings and the expected cash stay hidden until the drawer is counted at close. A manager can see them." />
                <MoneyRow label="Sales" value={String(sm.salesCount ?? 0)} />
                {Number(sm.refundCount) > 0 ? <MoneyRow label="Returns" value={String(sm.refundCount)} /> : null}
                {Number(sm.voidCount) > 0 ? <MoneyRow label="Voids" value={String(sm.voidCount)} tone="danger" /> : null}
              </View>
            ) : (
              <>
                <View>
                  <Text style={theme.type.overline}>CASH SUMMARY</Text>
                  <MoneyRow label="Opening float" value={kes(sm.openingFloat)} />
                  <MoneyRow label="Cash sales" value={kes(sm.cashSales)} />
                  {Number(sm.totalCashIn) > 0 ? <MoneyRow label="(+) Cash in" value={kes(sm.totalCashIn)} /> : null}
                  {Number(sm.cashRefunds) > 0 ? <MoneyRow label="(−) Cash refunds" value={`−${kes(sm.cashRefunds)}`} tone="danger" /> : null}
                  {Number(sm.totalCashOut) > 0 ? <MoneyRow label="(−) Cash out" value={`−${kes(sm.totalCashOut)}`} tone="danger" /> : null}
                  <MoneyRow label="Expected cash" value={kes(sm.expectedCash)} strong />
                </View>
                <View>
                  <Text style={theme.type.overline}>SALES SUMMARY</Text>
                  {Number(sm.cashSales) > 0 ? <MoneyRow label="Cash" value={kes(sm.cashSales)} /> : null}
                  {Number(sm.mpesaSales) > 0 ? <MoneyRow label="M-Pesa" value={kes(sm.mpesaSales)} /> : null}
                  {Number(sm.cardSales) > 0 ? <MoneyRow label="Card" value={kes(sm.cardSales)} /> : null}
                  {Number(sm.creditSales) > 0 ? <MoneyRow label="Credit" value={kes(sm.creditSales)} /> : null}
                  <MoneyRow label="Total sales" value={kes(sm.totalSales)} strong />
                  <MoneyRow label="Sales count" value={String(sm.salesCount ?? 0)} />
                  {Number(sm.totalRefunds) > 0 ? <MoneyRow label={`(−) Refunds (${sm.refundCount || 0})`} value={`−${kes(sm.totalRefunds)}`} tone="danger" /> : null}
                  {Number(sm.totalRefunds) > 0 ? <MoneyRow label="Net sales" value={kes(sm.netSales)} strong /> : null}
                  {Number(sm.voidCount) > 0 ? <MoneyRow label="Voids" value={String(sm.voidCount)} tone="danger" /> : null}
                </View>
              </>
            )}
            {(sm.byCashier?.length ?? 0) > 1 ? (
              <View>
                <Text style={theme.type.overline}>BY CASHIER</Text>
                {sm.byCashier!.map((c) => (
                  <MoneyRow key={c.cashier || 'none'} label={`${c.name} · ${c.salesCount} sale(s)${c.voidCount ? ` · ${c.voidCount} void(s)` : ''}`}
                    value={sm.blind ? '' : kes(c.totalSales)} />
                ))}
              </View>
            ) : null}
            {data!.movements?.length ? (
              <View>
                <Text style={theme.type.overline}>MOVEMENTS</Text>
                {data!.movements.map((m) => (
                  <MoneyRow key={m._id} label={`${m.type.replace(/_/g, ' ')}${m.reason ? ` · ${m.reason}` : ''} · ${fmtDateTime(m.createdAt)}`}
                    value={`${m.type === 'cash_out' ? '−' : ''}${kes(m.amount)}`} tone={m.type === 'cash_out' ? 'danger' : undefined} />
                ))}
              </View>
            ) : null}
          </>
        )}
    </PosSheet>
  );
}

/* ── Close shift: blind note-and-coin count, or one typed total ─────────── */

function CountRow({ denom, value, onChange }: { denom: number; value?: string | number; onChange: (d: number, v: string) => void }) {
  const qty = Math.max(0, Math.floor(Number(value || 0)));
  return (
    <View style={s.countRow}>
      <Text style={s.denom}>{denom.toLocaleString('en-US')}</Text>
      <Text style={s.times}>×</Text>
      <TextInput style={s.countInput} keyboardType="number-pad" placeholder="0" placeholderTextColor={color.placeholder}
        value={value === undefined ? '' : String(value)} onChangeText={(v) => onChange(denom, v.replace(/\D/g, ''))} selectTextOnFocus
        accessibilityLabel={`Number of ${denom} shilling notes or coins`} />
      <Text style={s.countAmt}>{qty ? kes(qty * denom) : ''}</Text>
    </View>
  );
}

/* A count off by more than the company's allowed gap: the parent moves `step` to "recount" (count again
   from nothing) and then "reason" (say why; a manager approves), as the server asks. */
export function CloseShiftSheet({ visible, sessionNumber, tillName, branchName, step, onRecount, onClose, onConfirm, overlay }: {
  visible: boolean; sessionNumber?: string; tillName?: string; branchName?: string; step: CloseStep; onRecount: () => void; onClose: () => void;
  onConfirm: (f: { byTotal: boolean; total: string; count: CashCount; notes: string; stage: CloseStep['stage']; reason: string; reasonNote: string }) => Promise<void>;
  overlay?: ReactNode;
}) {
  const [count, setCount] = useState<CashCount>({});
  const [byTotal, setByTotal] = useState(false);
  const [total, setTotal] = useState('');
  const [notes, setNotes] = useState('');
  const [reason, setReason] = useState('');
  const [reasonNote, setReasonNote] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (d: number, v: string) => setCount((p) => ({ ...p, [d]: v }));
  const counted = byTotal ? Number(total || 0) : cashCountTotal(count);
  // a recount starts from nothing, so the first figure can't just be typed back in
  useEffect(() => { if (step.stage === 'recount') { setCount({}); setTotal(''); } }, [step.stage, step.message]);
  const giving = step.stage === 'reason';
  const confirm = async () => {
    if (giving && !reason) { milikAlert('Reason needed', 'Choose why the count is off'); return; }
    if (giving && reason === 'other' && !reasonNote.trim()) { milikAlert('Reason needed', 'Say what happened'); return; }
    setBusy(true);
    try { await onConfirm({ byTotal, total, count, notes, stage: step.stage, reason, reasonNote }); } finally { setBusy(false); }
  };
  const title = busy ? 'Closing…' : giving ? 'Close with this reason' : `${step.stage === 'recount' ? 'Recount: close' : 'Close'} with ${kes(counted)}`;

  return (
    <PosSheet
      visible={visible}
      title={`Close shift — #${sessionNumber || ''}`}
      subtitle={`${tillName || ''}${branchName ? ` · ${branchName}` : ''} — count every note and coin in the drawer, float included. The till's figure is shown after you close.`}
      onClose={onClose}
      tall
      overlay={overlay}
      footer={<Button title={title} variant="danger" flex loading={busy} onPress={confirm} />}
    >
      {step.stage === 'recount' && step.message ? <Notice tone="warning" text={step.message} /> : null}
      {giving ? (
        <View style={{ gap: space.sm }}>
          <Notice tone="danger" text={step.message || 'The count is still off.'} />
          <View style={s.countedBar}>
            <Text style={s.countedLbl}>CASH COUNTED</Text>
            <Text style={s.countedVal}>{kes(counted)}</Text>
          </View>
          <View style={{ flexDirection: 'row' }}><Chip label="Count again" onPress={onRecount} /></View>
          <Text style={theme.type.overline}>WHY IS IT OFF?</Text>
          <View style={s.reasons}>
            {CASH_DIFF_REASONS.filter((r) => step.short || !r.shortOnly).map((r) => (
              <Chip key={r.value} label={r.label} active={reason === r.value} onPress={() => setReason(r.value)} />
            ))}
          </View>
          <TextField label="What happened" hint={reason === 'other' ? 'needed' : 'optional'} value={reasonNote} onChangeText={setReasonNote} placeholder="e.g. Paid the cleaner KES 200 from the drawer" maxLength={500} />
        </View>
      ) : byTotal ? (
        <TextField label="Cash counted in drawer" prefix="KES" value={total} onChangeText={(v) => setTotal(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" autoFocus />
      ) : (
        <View style={s.countCols}>
          <View style={{ flex: 1 }}>
            <Text style={theme.type.overline}>NOTES</Text>
            {NOTES.map((d) => <CountRow key={d} denom={d} value={count[d]} onChange={set} />)}
          </View>
          <View style={{ flex: 1 }}>
            <Text style={theme.type.overline}>COINS</Text>
            {COINS.map((d) => <CountRow key={d} denom={d} value={count[d]} onChange={set} />)}
          </View>
        </View>
      )}
      {!byTotal && !giving ? (
        <View style={s.countedBar}>
          <Text style={s.countedLbl}>CASH COUNTED</Text>
          <Text style={s.countedVal}>{kes(counted)}</Text>
        </View>
      ) : null}
      {!giving ? (
        <View style={{ flexDirection: 'row' }}>
          <Chip label={byTotal ? 'Count note by note instead' : 'Type one total instead'} onPress={() => setByTotal((v) => !v)} />
        </View>
      ) : null}
      <TextField label="Closing note" hint="optional" value={notes} onChangeText={setNotes} placeholder="e.g. 1,000 note torn, kept aside" />
      <Notice tone="danger" text="Once closed, no further sales can be posted until a new shift is opened on this till." />
    </PosSheet>
  );
}

export function ShiftClosedSheet({ result, onClose }: { result: XRead | null; onClose: () => void }) {
  const sm = result?.summary || {};
  const v = Number(sm.cashVariance || 0);
  const vl = varianceLabel(v);
  return (
    <PosSheet visible={!!result} title={`Shift closed — #${result?.session?.sessionNumber || ''}`} onClose={onClose}
      footer={<Button title="Done" flex onPress={onClose} />}>
      <MoneyRow label="Cash counted" value={kes(sm.countedCash)} strong />
      <MoneyRow label="Till expected" value={kes(sm.expectedCash)} />
      <View style={[s.variance, { backgroundColor: tones[vl.tone].bg, borderColor: tones[vl.tone].border }]}>
        <Text style={[s.varTxt, { color: tones[vl.tone].fg }]}>{vl.label}</Text>
        <Text style={[s.varTxt, { color: tones[vl.tone].fg }]}>{kes(Math.abs(v))}</Text>
      </View>
      <MoneyRow label="Takings" value={kes(sm.totalSales)} />
      {Number(sm.totalRefunds) > 0 ? <MoneyRow label="(−) Refunds" value={`−${kes(sm.totalRefunds)}`} tone="danger" /> : null}
      <MoneyRow label="Sales" value={String(sm.salesCount ?? 0)} />
    </PosSheet>
  );
}

const s = StyleSheet.create({
  lbl:        { fontSize: 12.5, fontWeight: '700', color: color.text },
  hint:       { fontSize: 11.5, color: color.textMuted },
  box:        { borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, borderRadius: radius.md },
  acc:        { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, minHeight: 44 },
  sep:        { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  radio:      { width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: color.textFaint },
  radioOn:    { borderColor: color.primary, backgroundColor: color.primary },
  accTxt:     { flex: 1, fontSize: 13.5, color: color.text },
  countCols:  { flexDirection: 'row', gap: space.md },
  reasons:    { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  countRow:   { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 42, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.divider },
  denom:      { width: 44, textAlign: 'right', fontSize: 13.5, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'] },
  times:      { color: color.textFaint },
  countInput: { width: 48, height: 34, borderWidth: 1, borderColor: color.border, borderRadius: radius.sm, textAlign: 'right', paddingHorizontal: 6, fontSize: 14, color: color.text, paddingVertical: 0 },
  countAmt:   { flex: 1, textAlign: 'right', fontSize: 11, color: color.textSecondary, fontVariant: ['tabular-nums'] },
  countedBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: color.primary, borderRadius: radius.sm, paddingHorizontal: space.md, paddingVertical: space.sm },
  countedLbl: { ...theme.type.overline, color: color.textInverse },
  countedVal: { fontSize: 18, fontWeight: '800', color: color.textInverse, fontVariant: ['tabular-nums'] },
  variance:   { flexDirection: 'row', justifyContent: 'space-between', borderWidth: 1, borderRadius: radius.sm, paddingHorizontal: space.md, paddingVertical: space.sm, marginVertical: space.xs },
  varTxt:     { fontSize: 15, fontWeight: '800', fontVariant: ['tabular-nums'] },
});

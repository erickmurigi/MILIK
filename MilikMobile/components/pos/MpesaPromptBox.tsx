// M-Pesa prompt (STK push) inside an M-Pesa payment line (web components/pos/MpesaPromptModal.jsx).
// Sends a PIN prompt to the customer's phone, waits for the answer, and hands back the paid request:
// the sale then sends { method: 'mpesa', stkRequest } and the server takes the amount and code from it.
// "Already paid" lists money that came in on a prompt but never reached a sale, so it can still be used.
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Button, TextField, theme, tones } from '../milik';
import { posApi } from '../../services/posApi';
import { kes, normalizePhone, type MpesaPrompt } from '../../utils/pos';

const { color, radius, space } = theme;
const POLL_MS = 3000;
const GIVE_UP_MS = 120_000;
const errText = (e: any, fallback: string) => e?.response?.data?.message || e?.message || fallback;

export default function MpesaPromptBox({
  sessionId, locationId, cashierToken, defaultPhone, defaultAmount, usedIds, onPaid,
}: {
  sessionId: string; locationId: string; cashierToken?: string; defaultPhone: string; defaultAmount: number;
  usedIds: string[]; onPaid: (r: MpesaPrompt) => void;
}) {
  const [phone, setPhone] = useState(defaultPhone);
  const [request, setRequest] = useState<(MpesaPrompt & { note?: string }) | { status: 'error'; message: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);
  const [unclaimed, setUnclaimed] = useState<MpesaPrompt[] | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startedAt = useRef(0);
  const alive = useRef(true);
  const amount = Math.floor(defaultAmount);

  const stop = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  useEffect(() => { alive.current = true; return () => { alive.current = false; stop(); }; }, []);

  const poll = useCallback((id: string) => {
    stop();
    timer.current = setTimeout(async () => {
      if (!alive.current) return;
      try {
        const r = await posApi.getMpesaPrompt(id, cashierToken);
        if (!alive.current) return;
        setRequest(r);
        if (r?.status === 'pending') {
          if (Date.now() - startedAt.current >= GIVE_UP_MS) setGaveUp(true); else poll(id);
        }
      } catch {
        if (!alive.current) return;
        if (Date.now() - startedAt.current < GIVE_UP_MS) poll(id); else setGaveUp(true);
      }
    }, POLL_MS);
  }, [cashierToken]);

  const send = async () => {
    if (!normalizePhone(phone)) return setRequest({ status: 'error', message: "Enter the customer's M-Pesa number, e.g. 0712345678" });
    if (!(amount >= 1)) return setRequest({ status: 'error', message: 'Enter the M-Pesa amount on this line first (whole shillings)' });
    setSending(true);
    try {
      const r = await posApi.sendMpesaPrompt({ session: sessionId, phone, amount, ...(cashierToken ? { cashierToken } : {}) });
      startedAt.current = Date.now(); setGaveUp(false); setRequest(r);
      if (r?.status === 'pending') poll(r._id);
    } catch (e: any) {
      const existing: MpesaPrompt | undefined = e?.response?.status === 409 ? e?.response?.data?.data : undefined;
      if (existing?._id) {
        startedAt.current = Date.now();
        setRequest({ ...existing, note: errText(e, '') });
        if (existing.status === 'pending') poll(existing._id);
      } else setRequest({ status: 'error', message: errText(e, 'Could not send the M-Pesa prompt') });
    } finally { setSending(false); }
  };

  const loadUnclaimed = async () => {
    try { setUnclaimed(await posApi.unclaimedMpesa(locationId, cashierToken)); }
    catch (e) { setUnclaimed([]); setRequest({ status: 'error', message: errText(e, 'Could not load M-Pesa payments') }); }
  };

  const req = request && '_id' in request ? request : null; // a real prompt (not a local error)
  const waiting = req?.status === 'pending';
  const paid = req?.status === 'paid';
  const failed = !!request && !waiting && !paid;
  const tone = paid ? tones.success : failed ? tones.danger : tones.warning;
  const rows = (unclaimed || []).filter((r) => !usedIds.includes(String(r._id)));

  return (
    <View style={s.box}>
      <TextField label="Customer's M-Pesa number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="0712345678" editable={!waiting && !paid} />
      {defaultAmount > amount ? <Text style={s.hint}>M-Pesa takes whole shillings — take the {kes(defaultAmount - amount)} cents in cash.</Text> : null}
      {request ? (
        <View style={[s.msg, { borderColor: tone.border, backgroundColor: tone.bg }]}>
          {'note' in request && request.note ? <Text style={[s.msgTxt, { color: tone.fg, fontWeight: '400' }]}>{request.note}</Text> : null}
          <Text style={[s.msgTxt, { color: tone.fg }]}>{request.message}</Text>
          {waiting && gaveUp ? <Text style={[s.msgTxt, { color: tone.fg, fontWeight: '400' }]}>No answer yet. If the customer paid, tap Check again — or look under Already paid later.</Text> : null}
        </View>
      ) : null}
      {req && paid ? (
        <Button title={`Use ${kes(req.paidAmount || req.amount)}`} icon="checkmark" flex onPress={() => { stop(); onPaid(req); }} />
      ) : req && waiting ? (
        <Button title={gaveUp ? 'Check again' : 'Waiting for the customer…'} variant="outline" flex disabled={!gaveUp}
          onPress={() => { startedAt.current = Date.now(); setGaveUp(false); poll(req._id); }} />
      ) : (
        <Button title={sending ? 'Sending…' : failed ? 'Send again' : `Send prompt for ${kes(amount)}`} icon="phone-portrait-outline" flex loading={sending} onPress={send} />
      )}
      {!waiting ? (
        <Pressable onPress={loadUnclaimed} hitSlop={6} accessibilityRole="button">
          <Text style={s.link}>Already paid? Show unused M-Pesa payments</Text>
        </Pressable>
      ) : null}
      {unclaimed && !waiting ? (rows.length ? rows.map((r) => (
        <Pressable key={r._id} onPress={() => { stop(); onPaid(r); }} style={s.row} accessibilityRole="button">
          <Text style={s.rowTxt} numberOfLines={1}><Text style={{ fontWeight: '800' }}>{r.receiptNumber || 'Confirmed'}</Text> · {r.phone}</Text>
          <Text style={s.rowAmt}>{kes(r.paidAmount || r.amount)}</Text>
        </Pressable>
      )) : <Text style={s.hint}>No unused M-Pesa payments in the last 3 days.</Text>) : null}
    </View>
  );
}

const s = StyleSheet.create({
  box:    { gap: space.sm },
  hint:   { fontSize: 12, color: color.textSecondary },
  msg:    { borderWidth: 1, borderRadius: radius.sm, padding: space.sm, gap: 4 },
  msgTxt: { fontSize: 12.5, fontWeight: '700' },
  link:   { fontSize: 12.5, fontWeight: '700', color: color.primary },
  row:    { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: color.border },
  rowTxt: { flex: 1, fontSize: 12.5, color: color.text },
  rowAmt: { fontSize: 13, fontWeight: '800', fontVariant: ['tabular-nums'], color: color.text },
});

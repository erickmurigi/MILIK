// After a sale: the receipt on screen, Print / Share PDF (same layout as the web receipt), SMS it, take
// goods back (Return) or void the whole sale (reason + manager PIN when the cashier can't void).
// The parent keys it by sale id, so another sale starts with a clean form.
import { ReactNode, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import PosSheet, { MoneyRow } from './PosSheet';
import { Button, Notice, TextField, theme, milikAlert } from '../milik';
import { kes, methodLabel, type SaleDoc } from '../../utils/pos';
import type { ReceiptCompany, ReceiptContext } from '../../utils/posReceiptHtml';
import { printReceipt, shareReceiptPdf } from './receiptPrint';
import { fmtQty, serialsText } from '../../utils/inventory';

const { color, radius, space } = theme;

export default function ReceiptSheet({ sale, visible, onClose, company, ctx, smsBusy, onSms, onReturn, onVoid, overlay }: {
  sale: SaleDoc | null; visible: boolean; onClose: () => void; company: ReceiptCompany; ctx: ReceiptContext;
  smsBusy: boolean; onSms: (phone?: string) => void; onReturn: () => void; onVoid: (reason: string) => Promise<boolean>;
  overlay?: ReactNode;
}) {
  const [phone, setPhone] = useState('');
  const [askPhone, setAskPhone] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<'' | 'print' | 'share' | 'void'>('');
  if (!sale) return null;

  const voided = sale.status === 'voided';
  const run = async (kind: 'print' | 'share') => {
    setBusy(kind);
    try { await (kind === 'print' ? printReceipt(sale, company, ctx) : shareReceiptPdf(sale, company, ctx)); }
    catch (e: any) { if (!/cancel/i.test(String(e?.message || ''))) milikAlert('Not done', e?.message || 'The receipt could not be prepared.'); }
    finally { setBusy(''); }
  };
  const sms = () => {
    if (sale.customerPhone) { onSms(); return; }
    if (!askPhone) { setAskPhone(true); return; }
    if (phone.trim()) onSms(phone.trim());
  };
  const doVoid = async () => {
    setBusy('void');
    try { if (await onVoid(reason)) { setVoiding(false); setReason(''); } } finally { setBusy(''); }
  };
  const etims = sale.etims;

  return (
    <PosSheet
      visible={visible}
      title={`Sale done — ${sale.receiptNumber || ''}`}
      subtitle={Number(sale.change) > 0 ? `Change ${kes(sale.change)}` : kes(sale.grandTotal)}
      onClose={onClose}
      tall
      overlay={overlay}
      footer={(
        <>
          <Button title="Print" icon="print-outline" variant="outline" compact flex loading={busy === 'print'} onPress={() => run('print')} />
          <Button title="Share PDF" icon="share-outline" variant="outline" compact flex loading={busy === 'share'} onPress={() => run('share')} />
          <Button title={sale.smsSentAt ? 'SMS sent' : 'SMS'} icon="chatbubble-outline" variant="outline" compact flex loading={smsBusy} onPress={sms} />
        </>
      )}
    >
      {Number(sale.change) > 0 ? (
        <View style={s.changeBox}>
          <Text style={s.changeLbl}>CHANGE DUE</Text>
          <Text style={s.changeVal}>{kes(sale.change)}</Text>
        </View>
      ) : null}
      {voided ? <Notice tone="danger" text="This sale was voided." /> : null}
      <View style={s.lines}>
        {(sale.lines || []).map((l, i) => (
          <View key={l._id || i} style={[s.lineRow, i > 0 && s.sep]}>
            <View style={{ flex: 1 }}>
              <Text style={s.lineName} numberOfLines={1}>{l.productName} × {fmtQty(l.qty)}</Text>
              {l.serials?.length ? <Text style={s.lineSn}>{serialsText(l.serials, 20)}</Text> : null}
            </View>
            <Text style={s.lineAmt}>{kes(l.lineTotal)}</Text>
          </View>
        ))}
      </View>
      <View>
        {Number(sale.totalDiscount) > 0 ? <MoneyRow label="Subtotal" value={kes(sale.subtotal)} /> : null}
        {Number(sale.totalDiscount) > 0 ? <MoneyRow label="Discount" value={`−${kes(sale.totalDiscount)}`} tone="danger" /> : null}
        {Number(sale.totalVat) > 0 ? <MoneyRow label={sale.pricesIncludeVat ? 'VAT (included)' : 'VAT'} value={kes(sale.totalVat)} /> : null}
        <MoneyRow label="Total" value={kes(sale.grandTotal)} strong />
        {(sale.payments || []).map((p, i) => (
          <MoneyRow key={i} label={`${methodLabel(p.method)}${p.ref ? ` (${p.ref})` : ''}`} value={kes(p.amount)} />
        ))}
      </View>
      {etims && etims.status !== 'cancelled' ? (
        <Notice
          tone={etims.status === 'sent' ? 'success' : 'warning'}
          text={etims.status === 'sent' ? `KRA eTIMS · CU invoice ${etims.invoiceNumber || ''}` : `KRA eTIMS: ${etims.status === 'failed' ? 'not sent yet' : 'pending'} — reprint from Sales History once sent.`}
        />
      ) : null}
      {askPhone && !sale.customerPhone ? (
        <TextField label="Customer's phone number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoFocus
          returnKeyType="send" onSubmitEditing={sms} hint="Tap SMS again to send" />
      ) : null}

      {!voided ? (
        voiding ? (
          <View style={{ gap: space.sm }}>
            <TextField label="Reason for voiding" required value={reason} onChangeText={setReason} multiline maxLength={300} autoFocus
              placeholder="e.g. Wrong product scanned" />
            <View style={s.row}>
              <Button title="Back" variant="outline" flex onPress={() => { setVoiding(false); setReason(''); }} disabled={busy === 'void'} />
              <Button title="Void this sale" variant="danger" flex loading={busy === 'void'} disabled={!reason.trim()} onPress={doVoid} />
            </View>
          </View>
        ) : (
          <View style={s.row}>
            <Button title="Return items" icon="arrow-undo-outline" variant="outline" flex compact onPress={onReturn} />
            <Button title="Void sale" icon="ban-outline" variant="danger" flex compact onPress={() => setVoiding(true)} />
          </View>
        )
      ) : null}
    </PosSheet>
  );
}

const s = StyleSheet.create({
  changeBox: { backgroundColor: color.accentTint, borderRadius: radius.md, padding: space.md, alignItems: 'center' },
  changeLbl: { ...theme.type.overline, color: color.accent },
  changeVal: { ...theme.type.display, color: color.accent, fontVariant: ['tabular-nums'] },
  lines:     { borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, borderRadius: radius.md, paddingHorizontal: space.md },
  lineRow:   { flexDirection: 'row', justifyContent: 'space-between', gap: space.md, paddingVertical: space.sm },
  sep:       { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  lineName:  { flex: 1, fontSize: 13.5, color: color.text },
  lineSn:    { fontSize: 11.5, color: color.textMuted, marginTop: 1 },
  lineAmt:   { fontSize: 13.5, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
  row:       { flexDirection: 'row', gap: space.sm },
});

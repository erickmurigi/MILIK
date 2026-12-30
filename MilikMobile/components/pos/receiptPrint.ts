// Print or share a till receipt from the phone: the web's receipt layout (utils/posReceiptHtml.ts) through expo-print.
// When the sale went to KRA eTIMS the latest KRA status and QR code are fetched first, like the web.
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import { posApi } from '../../services/posApi';
import { buildReceiptHtml, receiptHeightPt, receiptWidthPt, type ReceiptCompany, type ReceiptContext, type ReceiptKra } from '../../utils/posReceiptHtml';
import type { SaleDoc } from '../../utils/pos';

const kraFor = async (sale: SaleDoc): Promise<ReceiptKra> => {
  if (!sale?.etims || !sale._id) return null;
  try { return await posApi.saleEtims(sale._id); } catch { return { etims: sale.etims, qrSvg: '' }; }
};

export const printReceipt = async (sale: SaleDoc, company: ReceiptCompany, ctx: ReceiptContext) => {
  const kra = await kraFor(sale);
  const html = buildReceiptHtml(sale, company, ctx, kra);
  await Print.printAsync({ html, width: receiptWidthPt(ctx.settings), height: receiptHeightPt(sale, ctx.settings, kra) });
};

export const shareReceiptPdf = async (sale: SaleDoc, company: ReceiptCompany, ctx: ReceiptContext) => {
  const kra = await kraFor(sale);
  const html = buildReceiptHtml(sale, company, ctx, kra);
  const { uri } = await Print.printToFileAsync({ html, width: receiptWidthPt(ctx.settings), height: receiptHeightPt(sale, ctx.settings, kra) });
  const name = `Receipt-${String(sale.receiptNumber || sale._id).replace(/[^\w-]+/g, '_')}.pdf`;
  const named = new File(Paths.cache, name);
  if (named.exists) named.delete();
  new File(uri).move(named);
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device.');
  await Sharing.shareAsync(named.uri, { mimeType: 'application/pdf', dialogTitle: name, UTI: 'com.adobe.pdf' });
};

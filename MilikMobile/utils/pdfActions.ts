import AsyncStorage from '@react-native-async-storage/async-storage';
import { File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { API_BASE_URL, STORAGE_KEYS } from '../constants';

// Backend PDF routes (tenant-invoices/:id/pdf, rent-payments/:id/pdf, ...) are plain
// `verifyUser`-gated endpoints — FileSystem's downloader doesn't go through services/api.ts's
// axios interceptors, so the bearer token has to be attached here by hand.
const downloadPdf = async (path: string, filename: string): Promise<string> => {
  const token = await AsyncStorage.getItem(STORAGE_KEYS.AUTH_TOKEN);
  const destination = new File(Paths.cache, filename);
  const file = await File.downloadFileAsync(`${API_BASE_URL}${path}`, destination, {
    idempotent: true,
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  return file.uri;
};

export const sharePdf = async (path: string, filename: string): Promise<void> => {
  const uri = await downloadPdf(path, filename);
  const available = await Sharing.isAvailableAsync();
  if (!available) throw new Error('Sharing is not available on this device.');
  await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: filename });
};

export const printPdf = async (path: string, filename: string): Promise<void> => {
  const uri = await downloadPdf(path, filename);
  await Print.printAsync({ uri });
};

// Documents built on the phone (the tenant statement, like the web app's printout) rather than
// downloaded from the server: render the HTML to a PDF, give it a readable name, then share or print.
const htmlToNamedPdf = async (html: string, filename: string): Promise<string> => {
  const { uri } = await Print.printToFileAsync({ html, width: 595, height: 842 }); // A4
  const named = new File(Paths.cache, filename);
  if (named.exists) named.delete();
  new File(uri).move(named);
  return named.uri;
};

export const shareHtmlPdf = async (html: string, filename: string): Promise<void> => {
  const uri = await htmlToNamedPdf(html, filename);
  const available = await Sharing.isAvailableAsync();
  if (!available) throw new Error('Sharing is not available on this device.');
  await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: filename, UTI: 'com.adobe.pdf' });
};

export const printHtml = async (html: string): Promise<void> => {
  await Print.printAsync({ html });
};

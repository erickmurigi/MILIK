import api from '../services/api';

/**
 * Uploads a single local file (from PhotoPicker's camera/library pick) to a multipart endpoint
 * under a given field name — unlike uploadImages.ts, this does not force an image/* mimetype,
 * since the deal-document / payment-evidence endpoints also accept PDFs. Today this only ever
 * sends a picked photo (image/jpeg), since there is no PDF picker wired into the app, but the
 * helper itself is mimetype-agnostic so a PDF path can be added later without touching callers.
 */
export async function uploadDocument(
  endpoint: string,
  uri: string,
  opts: { fieldName?: string; label?: string } = {},
): Promise<any> {
  const fieldName = opts.fieldName || 'document';
  const formData = new FormData();
  const filename = uri.split('/').pop() || 'document.jpg';
  const ext = (/\.(\w+)$/.exec(filename)?.[1] || 'jpg').toLowerCase();
  const type = `image/${ext === 'jpg' ? 'jpeg' : ext}`;
  // React Native's FormData accepts this { uri, name, type } file shape; it isn't part of the DOM FormData type.
  formData.append(fieldName, { uri, name: filename, type } as unknown as Blob);
  if (opts.label) formData.append('label', opts.label);
  const { data } = await api.post(endpoint, formData, { headers: { 'Content-Type': 'multipart/form-data' } });
  return data;
}

import api from '../services/api';

/** Uploads local photo URIs (from PhotoPicker) to a multipart endpoint; returns the server's updated image URL list. */
export async function uploadImages(endpoint: string, uris: string[]): Promise<string[]> {
  const formData = new FormData();
  uris.forEach((uri, i) => {
    const filename = uri.split('/').pop() || `photo_${i}.jpg`;
    const ext = (/\.(\w+)$/.exec(filename)?.[1] || 'jpg').toLowerCase();
    const type = `image/${ext === 'jpg' ? 'jpeg' : ext}`;
    // React Native's FormData accepts this { uri, name, type } file shape; it isn't part of the DOM FormData type.
    formData.append('images', { uri, name: filename, type } as unknown as Blob);
  });
  const { data } = await api.post(endpoint, formData, { headers: { 'Content-Type': 'multipart/form-data' } });
  return Array.isArray(data?.images) ? data.images : [];
}

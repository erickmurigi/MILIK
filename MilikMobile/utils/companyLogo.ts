import { API_BASE_URL } from '../constants';

const SITE_ORIGIN = API_BASE_URL.replace(/\/api\/?$/, '');

/**
 * A company's logo as something an <Image> (or a PDF's <img>) can load.
 * Logos are saved by the web app as embedded image data ("data:image/png;base64,…"); older ones may
 * be full links or a path on the Milik server. The old code only knew links and paths, so it
 * turned embedded logos into a broken address and no logo ever showed.
 */
export const companyLogoUri = (logo?: string | null): string | null => {
  const value = String(logo || '').trim();
  if (!value) return null;
  if (value.startsWith('data:image/') || /^https?:\/\//i.test(value)) return value;
  if (value.startsWith('/')) return `${SITE_ORIGIN}${value}`;
  return null; // anything else is not a loadable image
};

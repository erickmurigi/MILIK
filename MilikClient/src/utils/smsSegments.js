// SMS length rules: plain text (GSM-7) fits 160 characters in one SMS and 153 per part after that;
// any character outside ASCII switches the whole message to Unicode, 70 / 67. Providers bill per part.
export const countSmsInfo = (text = '') => {
  if (!text) return { chars: 0, segments: 0, remaining: 160, encoding: 'GSM-7' };
  // \x00-\x7F is the full ASCII range, deliberately — anything outside it needs Unicode SMS encoding.
  // eslint-disable-next-line no-control-regex
  const isUnicode = /[^\x00-\x7F]/.test(text);
  const maxSingle = isUnicode ? 70 : 160;
  const maxMulti  = isUnicode ? 67 : 153;
  const len = text.length;
  const segments = len <= maxSingle ? 1 : Math.ceil(len / maxMulti);
  const remaining = segments === 1 ? maxSingle - len : segments * maxMulti - len;
  return { chars: len, segments, remaining, encoding: isUnicode ? 'Unicode' : 'GSM-7' };
};

/** How full the current SMS part is, 0–100. */
export const smsSegmentProgress = (info) => {
  const maxPerSeg = info.segments === 1
    ? (info.encoding === 'Unicode' ? 70 : 160)
    : (info.encoding === 'Unicode' ? 67 : 153);
  return Math.min(100, Math.round(((maxPerSeg - info.remaining) / maxPerSeg) * 100));
};

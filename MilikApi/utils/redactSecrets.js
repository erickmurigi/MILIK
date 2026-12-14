// Bank / paybill callbacks can carry credentials (Co-op sends header.connectionPassword on every
// notification). The raw payload is kept for support and shown on the collections pages, so any
// credential-looking field is masked before it is stored or sent to the browser.
const SECRET_KEY = /password|passwd|passphrase|secret|token|api[-_]?key|signature|credential|authori[sz]ation|^pin$/i;
export const REDACTED = "[hidden]";

export const redactSecrets = (value, depth = 0) => {
  if (depth > 8 || value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((v) => redactSecrets(v, depth + 1));
  if (typeof value !== "object" || value instanceof Date) return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = SECRET_KEY.test(k) && v !== null && v !== undefined && v !== "" ? REDACTED : redactSecrets(v, depth + 1);
  }
  return out;
};

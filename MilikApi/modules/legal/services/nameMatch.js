// Name matching for the conflict check. Pure functions, no database.
//
// Names are compared as SETS of words, so word order never matters ("Kamau John Mwangi" = "John Mwangi
// Kamau"). Titles and company suffixes are dropped ("Dr", "Ltd", "Limited", "PLC"), small typos in longer
// words are forgiven ("Kamua" ~ "Kamau"), and an initial counts as half a word ("J. Kamau" ~ "John Kamau").

const STOP_WORDS = new Set([
  "mr", "mrs", "ms", "miss", "dr", "prof", "hon", "eng", "rev", "sir", "madam", "mama", "mzee",
  "the", "and", "of", "t/a", "ta",
  "ltd", "limited", "plc", "inc", "llp", "llc", "co", "company", "corp", "corporation", "group", "holdings", "kenya", "ke",
]);

export const STRONG_MATCH = 0.95;
export const POSSIBLE_MATCH = 0.6;

export const nameTokens = (name = "") => {
  const words = String(name || "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w && !STOP_WORDS.has(w));
  return [...new Set(words)];
};

// Order-free key: two names with the same words give the same key.
export const nameKey = (name = "") => nameTokens(name).sort().join(" ");

// Edit distance where swapping two neighbouring letters counts as one slip ("Kamua" for "Kamau"),
// the most common typing mistake in names.
const levenshtein = (a, b) => {
  if (a === b) return 0;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) d[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
};

export const wordSimilarity = (a, b) => {
  if (a === b) return 1;
  if ((a.length === 1 && b.startsWith(a)) || (b.length === 1 && a.startsWith(b))) return 0.5;
  const shorter = Math.min(a.length, b.length);
  if (shorter >= 5 && levenshtein(a, b) <= 1) return 0.9;
  if (shorter >= 8 && levenshtein(a, b) <= 2) return 0.8;
  return 0;
};

/**
 * 0..1 likeness of two names. 1 = the same words; >= STRONG_MATCH counts as the same name;
 * >= POSSIBLE_MATCH is worth a human look.
 */
export const compareNames = (left, right) => {
  const a = Array.isArray(left) ? left : nameTokens(left);
  const b = Array.isArray(right) ? right : nameTokens(right);
  if (!a.length || !b.length) return 0;

  const used = new Set();
  let weight = 0;
  let full = 0;
  for (const word of a) {
    let best = 0;
    let bestIndex = -1;
    b.forEach((other, index) => {
      if (used.has(index)) return;
      const s = wordSimilarity(word, other);
      if (s > best) { best = s; bestIndex = index; }
    });
    if (bestIndex >= 0 && best > 0) {
      used.add(bestIndex);
      weight += best;
      if (best >= 0.8) full += 1;
    }
  }

  const shortest = Math.min(a.length, b.length);
  const longest = Math.max(a.length, b.length);
  if (shortest === 1) {
    // "Safaricom" vs "Safaricom PLC" (suffix already dropped) is the same name; "Kamau" vs "John Kamau" is only a lead.
    if (!weight) return 0;
    return longest === 1 ? weight : Math.min(weight, POSSIBLE_MATCH);
  }
  // Two words in common is the floor for anything above a lead: a shared first name alone means nothing.
  if (full < 2) return 0;
  const coverage = weight / shortest;
  // Every word of the shorter name found, but the longer one has more ("John Kamau" vs "John Kamau Mwangi"):
  // likely the same person, not certain.
  return Math.round((shortest === longest ? coverage : Math.min(coverage, 0.9)) * 100) / 100;
};

// Index-friendly prefixes used to fetch candidates before scoring: the first three letters of each word
// catch typos after the third letter, which is where almost all of them are.
export const candidatePrefixes = (tokens = []) =>
  [...new Set(tokens.filter((t) => t.length >= 2).map((t) => t.slice(0, 3)))];

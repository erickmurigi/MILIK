// Rendered documents (statement PDFs, Excel exports) cached on local disk so every PM2 worker on the
// machine shares them and they survive a restart — a statement printed on one worker is instant on
// all the others. Keys are content keys (record id + status + updatedAt + company updatedAt), so an
// edited record simply gets a new key; nothing ever needs invalidating by hand.
//
// Writes are atomic (temp file + rename). The folder is pruned now and then: anything older than
// MAX_AGE_DAYS goes, then the oldest files until it is under MAX_BYTES.
import fs from "fs/promises";
import os from "os";
import path from "path";
import crypto from "crypto";

const DIR = process.env.DOC_CACHE_DIR || path.join(os.tmpdir(), "milik-doc-cache");
const MAX_BYTES = Number(process.env.DOC_CACHE_MAX_MB || 512) * 1024 * 1024;
const MAX_AGE_DAYS = 30;
const PRUNE_EVERY_WRITES = 40;

let ready = null;
let writesSincePrune = 0;

const ensureDir = () => (ready ||= fs.mkdir(DIR, { recursive: true }).catch(() => null));
const fileFor = (key, ext) => path.join(DIR, `${crypto.createHash("sha1").update(String(key)).digest("hex")}.${ext}`);

/** An ETag for a document version: stable for the same key, different whenever the record changes. */
export const documentEtag = (key, ext) => `"${crypto.createHash("sha1").update(`${key}::${ext}`).digest("base64url").slice(0, 27)}"`;

export const readCachedDocument = async (key, ext) => {
  if (!key) return null;
  try {
    const file = fileFor(key, ext);
    const buf = await fs.readFile(file);
    // touch so pruning keeps what is still being used
    const now = new Date();
    fs.utimes(file, now, now).catch(() => {});
    return buf;
  } catch {
    return null;
  }
};

export const hasCachedDocument = async (key, ext) => {
  if (!key) return false;
  try {
    await fs.access(fileFor(key, ext));
    return true;
  } catch {
    return false;
  }
};

export const pruneDocumentCache = async () => {
  try {
    const names = await fs.readdir(DIR);
    const stats = (await Promise.all(names.map(async (n) => {
      try {
        const st = await fs.stat(path.join(DIR, n));
        return { n, size: st.size, at: st.mtimeMs };
      } catch {
        return null;
      }
    }))).filter(Boolean).sort((a, b) => a.at - b.at);
    const cutoff = Date.now() - MAX_AGE_DAYS * 86400000;
    let total = stats.reduce((s, f) => s + f.size, 0);
    for (const f of stats) {
      const stale = f.at < cutoff || f.n.endsWith(".tmp");
      if (!stale && total <= MAX_BYTES) continue;
      await fs.unlink(path.join(DIR, f.n)).catch(() => {});
      total -= f.size;
    }
  } catch {
    // a cache that can't be pruned is still a cache
  }
};

export const writeCachedDocument = async (key, ext, buffer) => {
  if (!key || !buffer?.length) return;
  try {
    await ensureDir();
    const file = fileFor(key, ext);
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, buffer);
    await fs.rename(tmp, file);
    writesSincePrune += 1;
    if (writesSincePrune >= PRUNE_EVERY_WRITES) {
      writesSincePrune = 0;
      pruneDocumentCache();
    }
  } catch {
    // disk full / read-only: the document was still produced, just not cached
  }
};

// One render per document version at a time, however many clicks or workers' requests arrive.
const inFlight = new Map();

/**
 * Returns the cached document for `key`, or produces it once with `build()` and caches it.
 * Concurrent callers for the same key share the one build.
 */
export const getOrBuildDocument = async (key, ext, build) => {
  const cached = await readCachedDocument(key, ext);
  if (cached) return cached;
  const id = `${key}::${ext}`;
  if (inFlight.has(id)) return inFlight.get(id);
  const job = (async () => {
    const buffer = await build();
    await writeCachedDocument(key, ext, buffer);
    return buffer;
  })().finally(() => inFlight.delete(id));
  inFlight.set(id, job);
  return job;
};

export const documentCacheDir = DIR;

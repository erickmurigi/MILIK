// Cross-process cache invalidation.
//
// Each PM2 worker keeps small in-memory caches (e.g. the company context read on
// every authenticated request). When one worker changes the underlying data, the
// others must drop their copy too, or they serve stale settings — a locked company
// stays usable, a module switch doesn't apply — until the TTL runs out.
//
// invalidate() clears the local cache immediately and, when REDIS_URL is set,
// broadcasts over Redis pub/sub so every other worker (and server) clears theirs.
// Without Redis it degrades to local-only, which is exactly the old behaviour.
import { randomUUID } from "node:crypto";
import Redis from "ioredis";
import getRedisClient from "./redisClient.js";

const CHANNEL = "milik:cache-invalidate";
const PROCESS_ID = randomUUID();
const handlers = new Map(); // topic -> Set<(key|null) => void>
let subscriber = null;

const deliver = (topic, key) => {
  for (const fn of handlers.get(topic) || []) {
    try { fn(key); } catch (err) { console.error(`[cacheBus] ${topic} handler failed:`, err?.message || err); }
  }
};

const ensureSubscriber = () => {
  if (subscriber || !process.env.REDIS_URL) return;
  // Pub/sub needs its own connection: a subscribed client can't run other commands.
  subscriber = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: null, connectTimeout: 5000 });
  let warned = false;
  subscriber.on("error", (err) => {
    if (!warned) { warned = true; console.warn("[cacheBus] Redis subscriber error (will keep retrying):", err.message); }
  });
  subscriber.on("ready", () => { warned = false; });
  subscriber.subscribe(CHANNEL).catch(() => { /* retried on reconnect by ioredis */ });
  subscriber.on("message", (_channel, raw) => {
    try {
      const { topic, key, origin } = JSON.parse(raw);
      if (origin !== PROCESS_ID) deliver(topic, key ?? null);
    } catch { /* ignore malformed */ }
  });
};

/** Register a handler that clears a local cache. key === null means "clear everything". */
export const onInvalidate = (topic, fn) => {
  if (!handlers.has(topic)) handlers.set(topic, new Set());
  handlers.get(topic).add(fn);
  ensureSubscriber();
};

/** Clear `topic` (one key, or all when key is null) here and on every other process. */
export const invalidate = (topic, key = null) => {
  const normalizedKey = key == null ? null : String(key);
  deliver(topic, normalizedKey);
  const redis = getRedisClient();
  if (redis) {
    redis.publish(CHANNEL, JSON.stringify({ topic, key: normalizedKey, origin: PROCESS_ID })).catch(() => {});
  }
};

export const closeCacheBus = async () => {
  if (!subscriber) return;
  const s = subscriber;
  subscriber = null;
  try { await s.quit(); } catch { s.disconnect(); }
};

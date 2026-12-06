// Durable background jobs (BullMQ on Redis) with an in-process fallback.
//
// registerJob(name, handler, opts)   — call at module load in the file that owns the business logic.
// enqueueJob(name, data, opts)       — never throws; returns a job id (or null for an unknown job name).
// startJobWorkers / stopJobWorkers   — called from server.js; JOB_WORKERS=off disables workers on a process.
// getJobStatus(jobId, { businessId }) — scoped lookup; a job enqueued for another company reads as not found.
//
// Without REDIS_URL, or while Redis is unreachable, enqueueJob runs the handler in this process after the
// current request (setImmediate) — exactly the fire-and-forget behaviour that existed before the queue.
import { trackQueuedJob } from "../utils/jobHealth.js";
import { randomUUID } from "node:crypto";

const PREFIX = process.env.JOB_QUEUE_PREFIX || "milik";
const ID_SEPARATOR = "__"; // BullMQ custom ids may not contain ":"
const NAME_PATTERN = /^[A-Za-z0-9.-]+$/;

const DEFAULT_JOB_OPTS = {
  attempts: 3,
  backoff: { type: "exponential", delay: 5000 },
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600, count: 5000 },
};
const DEFAULT_WORKER_OPTS = {
  concurrency: 2,
  lockDuration: 5 * 60 * 1000, // renewed every lockDuration/2 while the job runs
};
const STOP_TIMEOUT_MS = 10_000;
const LOCAL_STATUS_LIMIT = 500;

const registry = new Map(); // name -> { handler, jobOpts, concurrency, lockDuration, rerunOnStall }
const queues = new Map();   // name -> Queue
const workers = new Map();  // name -> Worker
const localJobs = new Map(); // fallback-mode status, this process only

let bullmq = null;
let queueConnection = null;
let workersStarted = false;
let stopping = false;
let fallbackLogged = false;
let redisErrorLogged = false;

const redisUrl = () => process.env.REDIS_URL || "";
export const workersEnabled = () => String(process.env.JOB_WORKERS || "on").toLowerCase() !== "off";

const loadBullmq = async () => {
  if (!bullmq) bullmq = await import("bullmq");
  return bullmq;
};

const logFallbackOnce = (reason) => {
  if (fallbackLogged) return;
  fallbackLogged = true;
  console.warn(`[JobQueue] Fallback mode (${reason}) — background jobs run in-process after the response, without retries or durability.`);
};

const workerConnections = []; // one ioredis client per worker (BullMQ duplicates it for blocking reads)

// Shared connection for producers (Queue.add / getJob). Offline queue disabled so a dead Redis fails
// fast and the caller falls back instead of hanging.
const getQueueConnection = async () => {
  if (!redisUrl()) return null;
  if (queueConnection) return queueConnection;
  const { default: Redis } = await import("ioredis");
  queueConnection = new Redis(redisUrl(), { maxRetriesPerRequest: 1, enableOfflineQueue: false, connectTimeout: 5000 });
  queueConnection.on("error", (err) => {
    if (redisErrorLogged) return;
    redisErrorLogged = true;
    console.warn("[JobQueue] Redis error — jobs fall back to in-process until it reconnects:", err?.message || err);
  });
  queueConnection.on("ready", () => {
    redisErrorLogged = false;
    fallbackLogged = false;
    console.info("[JobQueue] Redis connected — durable background jobs active");
  });
  return queueConnection;
};

const getQueue = async (name) => {
  if (queues.has(name)) return queues.get(name);
  const { Queue } = await loadBullmq();
  const queue = new Queue(name, { connection: await getQueueConnection(), prefix: PREFIX });
  queue.on("error", () => {}); // connection errors are already logged once by the shared connection
  queues.set(name, queue);
  return queue;
};

const rememberLocal = (id, entry) => {
  localJobs.set(id, entry);
  if (localJobs.size > LOCAL_STATUS_LIMIT) localJobs.delete(localJobs.keys().next().value);
};

const runLocally = (name, payload, businessId) => {
  const { handler } = registry.get(name);
  const id = `local${ID_SEPARATOR}${name}${ID_SEPARATOR}${randomUUID()}`;
  const entry = { id, name, businessId, state: "waiting", progress: 0, result: null, error: null, createdAt: new Date(), finishedAt: null };
  rememberLocal(id, entry);
  setImmediate(async () => {
    entry.state = "active";
    try {
      entry.result = (await handler(payload, {
        jobId: id,
        attempt: 1,
        updateProgress: async (p) => { entry.progress = p; },
      })) ?? null;
      entry.state = "completed";
    } catch (err) {
      entry.state = "failed";
      entry.error = err?.message || String(err);
      console.error(`[JobQueue] ${name} failed (in-process):`, err);
    } finally {
      entry.finishedAt = new Date();
    }
  });
  return id;
};

const startWorker = async (name) => {
  if (workers.has(name)) return;
  const { Worker } = await loadBullmq();
  const { default: Redis } = await import("ioredis");
  const { handler, concurrency, lockDuration, rerunOnStall } = registry.get(name);
  const connection = new Redis(redisUrl(), { maxRetriesPerRequest: null });
  connection.on("error", () => {}); // reported once via the worker "error" event below
  workerConnections.push(connection);
  const worker = new Worker(
    name,
    (job) => handler(job.data?.payload, {
      jobId: job.id,
      attempt: job.attemptsMade + 1,
      updateProgress: (p) => job.updateProgress(p),
    }),
    {
      connection,
      prefix: PREFIX,
      concurrency,
      lockDuration,
      // A job whose lock was lost (process crash) is normally re-run once. Jobs that are not safe to
      // repeat (e.g. sending SMS) opt out: a stalled run is marked failed instead of re-run.
      maxStalledCount: rerunOnStall ? 1 : 0,
    }
  );
  let workerErrorLogged = false;
  worker.on("error", (err) => {
    if (workerErrorLogged) return;
    workerErrorLogged = true;
    console.warn(`[JobQueue] Worker ${name} error:`, err?.message || err);
  });
  worker.on("ready", () => { workerErrorLogged = false; });
  worker.on("failed", (job, err) => {
    console.error(`[JobQueue] ${name} job ${job?.id} failed (attempt ${job?.attemptsMade}):`, err?.message || err);
  });
  workers.set(name, worker);
};

/**
 * Register a job handler. handler(payload, { jobId, attempt, updateProgress }) — its return value is
 * stored as the job result. opts: attempts, backoff, concurrency, lockDuration, rerunOnStall (default
 * true; set false for jobs with external side effects that must not repeat).
 */
export const registerJob = (name, handler, opts = {}) => {
  if (!NAME_PATTERN.test(name)) throw new Error(`Invalid job name "${name}" — use letters, digits, "." or "-"`);
  if (typeof handler !== "function") throw new Error(`Job "${name}" needs a handler function`);
  const { concurrency, lockDuration, rerunOnStall = true, ...jobOpts } = opts;
  registry.set(name, {
    handler: trackQueuedJob(name, handler), // runs show in System Admin → Health
    jobOpts: { ...DEFAULT_JOB_OPTS, ...jobOpts },
    concurrency: concurrency || DEFAULT_WORKER_OPTS.concurrency,
    lockDuration: lockDuration || DEFAULT_WORKER_OPTS.lockDuration,
    rerunOnStall,
  });
  if (workersStarted && !stopping) startWorker(name).catch((err) => console.error(`[JobQueue] Could not start worker ${name}:`, err));
};

/**
 * Queue a registered job. Never throws. opts.businessId scopes the status lookup; any other opts are
 * passed to BullMQ (delay, priority, ...). Returns the job id, or null if the job name is unknown.
 */
export const enqueueJob = async (name, data = {}, opts = {}) => {
  const definition = registry.get(name);
  if (!definition) {
    console.error(`[JobQueue] enqueueJob: no job registered as "${name}"`);
    return null;
  }
  const { businessId = null, ...bullOpts } = opts;
  const scope = businessId ? String(businessId) : null;

  if (!redisUrl()) {
    logFallbackOnce("REDIS_URL not set");
    return runLocally(name, data, scope);
  }
  try {
    const connection = await getQueueConnection();
    if (connection.status !== "ready") {
      logFallbackOnce(`Redis ${connection.status}`);
      return runLocally(name, data, scope);
    }
    const queue = await getQueue(name);
    const jobId = `${name}${ID_SEPARATOR}${randomUUID()}`;
    await queue.add(name, { payload: data, businessId: scope }, { ...definition.jobOpts, ...bullOpts, jobId });
    return jobId;
  } catch (err) {
    logFallbackOnce(`enqueue failed: ${err?.message || err}`);
    return runLocally(name, data, scope);
  }
};

/** Status of a job id, or null when it does not exist or belongs to another business. */
export const getJobStatus = async (jobId, { businessId } = {}) => {
  const id = String(jobId || "");
  const scope = businessId ? String(businessId) : null;
  const local = localJobs.get(id);
  if (!scope) return null; // only business-scoped jobs are readable
  if (local) {
    if (local.businessId !== scope) return null;
    const { businessId: _ignored, ...rest } = local;
    return { ...rest, attempts: local.state === "waiting" ? 0 : 1, mode: "in-process" };
  }
  if (id.startsWith(`local${ID_SEPARATOR}`)) return null; // ran on another process, or expired
  const name = id.split(ID_SEPARATOR)[0];
  if (!registry.has(name) || !redisUrl()) return null;
  try {
    const connection = await getQueueConnection();
    if (connection.status !== "ready") return null;
    const { Job } = await loadBullmq();
    const job = await Job.fromId(await getQueue(name), id);
    if (!job) return null;
    if (job.data?.businessId !== scope) return null;
    return {
      id: job.id,
      name: job.name,
      state: await job.getState(),
      progress: job.progress ?? 0,
      attempts: job.attemptsMade,
      result: job.returnvalue ?? null,
      error: job.failedReason || null,
      createdAt: job.timestamp ? new Date(job.timestamp) : null,
      finishedAt: job.finishedOn ? new Date(job.finishedOn) : null,
      mode: "queue",
    };
  } catch (err) {
    console.warn("[JobQueue] Status lookup failed:", err?.message || err);
    return null;
  }
};

/** Starts a BullMQ worker for every registered job (and any registered later). Safe without Redis. */
export const startJobWorkers = async () => {
  stopping = false;
  if (!redisUrl()) {
    if (process.env.NODE_ENV === "production") {
      console.warn("[JobQueue] REDIS_URL is not set — background jobs will run in-process with no retries or durability. Set REDIS_URL in production.");
    }
    logFallbackOnce("REDIS_URL not set");
    return;
  }
  getQueueConnection().catch(() => {}); // warm the producer connection so early enqueues don't fall back
  if (!workersEnabled()) {
    console.info("[JobQueue] JOB_WORKERS=off — this process only enqueues jobs");
    return;
  }
  workersStarted = true;
  await Promise.all([...registry.keys()].map((name) => startWorker(name).catch((err) => {
    console.error(`[JobQueue] Could not start worker ${name}:`, err?.message || err);
  })));
  if (workers.size) console.info(`[JobQueue] Workers started: ${[...workers.keys()].join(", ")}`);
};

/** Stops taking new jobs, lets active ones finish (up to ~10 s), then closes Redis connections. */
export const stopJobWorkers = async () => {
  stopping = true;
  const closing = [...workers.values()].map(async (worker) => {
    let timer;
    const timedOut = await Promise.race([
      worker.close().then(() => false),
      new Promise((resolve) => { timer = setTimeout(() => resolve(true), STOP_TIMEOUT_MS); }),
    ]);
    clearTimeout(timer);
    // Interrupted jobs keep their lock until it expires, then another worker picks them up (stall recovery).
    if (timedOut) await worker.close(true).catch(() => {});
  });
  await Promise.allSettled(closing);
  await Promise.allSettled([...queues.values()].map((q) => q.close()));
  const clients = [...workerConnections.splice(0), queueConnection].filter(Boolean);
  await Promise.allSettled(clients.map((c) => c.quit().catch(() => c.disconnect())));
  workers.clear();
  queues.clear();
  queueConnection = null;
  workersStarted = false;
};

/** Express handler: GET .../jobs/:jobId — needs verifyUser upstream for req.user. */
export const jobStatusHandler = (resolveBusinessId) => async (req, res, next) => {
  try {
    const status = await getJobStatus(req.params.jobId, { businessId: resolveBusinessId(req) });
    if (!status) return res.status(404).json({ success: false, message: "Job not found" });
    return res.json({ success: true, data: status });
  } catch (err) {
    return next(err);
  }
};

// Test hooks
export const __resetJobQueueForTests = () => {
  registry.clear();
  localJobs.clear();
  fallbackLogged = false;
};

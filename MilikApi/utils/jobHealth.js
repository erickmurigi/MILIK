// Records every scheduled-job run (start, finish, duration, failure) so System Admin → Health can
// show a job that has stopped running or keeps failing. Stored in Mongo, not memory, because the
// jobs run on the primary worker while a health request may land on any worker.
import mongoose from "mongoose";

const jobHeartbeatSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true },
    schedule: { type: String, default: "" },
    everyMinutes: { type: Number, default: 1440 }, // expected gap between runs
    lastStartedAt: { type: Date, default: null },
    lastFinishedAt: { type: Date, default: null },
    lastOkAt: { type: Date, default: null },
    lastErrorAt: { type: Date, default: null },
    lastError: { type: String, default: "" },
    lastDurationMs: { type: Number, default: 0 },
    runs: { type: Number, default: 0 },
    failures: { type: Number, default: 0 },
  },
  { timestamps: true }
);

export const JobHeartbeat = mongoose.models.JobHeartbeat || mongoose.model("JobHeartbeat", jobHeartbeatSchema);

const record = (name, update) => JobHeartbeat.updateOne({ name }, update, { upsert: true }).catch(() => null);

/**
 * Wraps a cron callback. The callback receives `job`; a job that catches its own errors calls
 * job.fail(err) so the failure is still recorded. A thrown error is recorded and logged, never rethrown.
 */
export const trackJob = (name, { schedule = "", everyMinutes = 1440 } = {}, fn) => async () => {
  const started = Date.now();
  let failure = null;
  const job = { fail: (err) => { failure = failure || err || new Error("failed"); } };
  await record(name, { $set: { schedule, everyMinutes, lastStartedAt: new Date(started) } });
  try {
    await fn(job);
  } catch (err) {
    failure = err;
    console.error(`[Job ${name}] Error:`, err?.message || err);
  }
  const finished = new Date();
  const set = { lastFinishedAt: finished, lastDurationMs: finished - started };
  if (failure) Object.assign(set, { lastErrorAt: finished, lastError: String(failure?.message || failure).slice(0, 500) });
  else set.lastOkAt = finished;
  await record(name, { $set: set, $inc: { runs: 1, ...(failure ? { failures: 1 } : {}) } });
};

/** Job rows with a derived state: ok | failing | late | never. */
export const getJobHealth = async (now = Date.now()) => {
  const rows = await JobHeartbeat.find({}).sort({ name: 1 }).lean();
  return rows.map((r) => {
    const lastRun = r.lastFinishedAt ? new Date(r.lastFinishedAt).getTime() : 0;
    // late = no finished run within 1.5× its normal gap (+10 min slack)
    const lateAfterMs = (r.everyMinutes * 1.5 + 10) * 60 * 1000;
    let state = "ok";
    if (!lastRun) state = "never";
    else if (r.lastErrorAt && (!r.lastOkAt || new Date(r.lastErrorAt) >= new Date(r.lastOkAt))) state = "failing";
    else if (now - lastRun > lateAfterMs) state = "late";
    return { ...r, state };
  });
};

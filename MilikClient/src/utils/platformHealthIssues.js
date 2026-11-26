// Shared by HealthPanel (its own toolbar chips) and the System Admin Overview (its status banner)
// so "what needs a human" has one source of truth instead of two copies drifting apart.
const pct = (failed, sent) => (failed + sent ? Math.round((failed / (failed + sent)) * 100) : 0);

export const computeHealthIssues = (data) => {
  if (!data) return [];
  const out = [];
  if (!data.database?.ok) out.push(["bad", "Database not answering"]);
  const failing = data.jobs.filter((j) => j.state === "failing");
  const late = data.jobs.filter((j) => j.state === "late");
  if (failing.length) out.push(["bad", `${failing.length} job${failing.length > 1 ? "s" : ""} failing`]);
  if (late.length) out.push(["warn", `${late.length} job${late.length > 1 ? "s" : ""} late`]);
  for (const [ch, t] of Object.entries(data.messaging.totals || {})) {
    if (t.failedDay >= 5 && pct(t.failedDay, t.sentDay) >= 20) out.push(["bad", `${ch.toUpperCase()} failing (${pct(t.failedDay, t.sentDay)}% today)`]);
  }
  const unmatched = data.payments.reduce((s, p) => s + p.unmatchedWeek, 0);
  if (unmatched) out.push(["warn", `${unmatched} unmatched payment${unmatched > 1 ? "s" : ""} this week`]);
  if (data.licences.counts?.suspended) out.push(["warn", `${data.licences.counts.suspended} licence(s) suspended`]);
  const twoFa = data.security.last24h?.["auth.2fa_failed"]?.count || 0;
  if (twoFa >= 5) out.push(["bad", `${twoFa} wrong admin 2FA codes today`]);
  if ((data.server?.eventLoop?.lastMinuteP99Ms || 0) > (data.server?.eventLoop?.warnAtMs || 200)) out.push(["warn", "Server busy (event loop delay)"]);
  return out;
};

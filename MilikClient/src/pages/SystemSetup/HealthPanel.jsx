import React, { useCallback, useEffect, useMemo, useState } from "react";
import { FaRedoAlt } from "react-icons/fa";
import ListToolbar from "../../components/common/ListToolbar";
import { adminRequests, getErrorMessage } from "../../utils/requestMethods";
import { fmtDateTime } from "../../utils/dates";
import { computeHealthIssues } from "../../utils/platformHealthIssues";

// System Administration → Health: is Milik working for every client right now? One read of
// /platform-health, refreshed every minute while the page is open.

const REFRESH_MS = 60_000;
const TH = "border-b border-slate-200 bg-slate-50 px-2 py-1 text-left text-[10px] font-black uppercase tracking-wide text-slate-600";
const TD = "border-b border-gray-100 px-2 py-1 text-[11px] text-slate-800";
const NUM = `${TD} text-right tabular-nums`;

const Chip = ({ children, tone }) => (
  <span className={`shrink-0 border px-1.5 py-0.5 text-[10px] font-bold ${tone === "bad" ? "border-red-200 bg-red-50 text-red-700" : tone === "warn" ? "border-amber-200 bg-amber-50 text-amber-800" : tone === "good" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-white text-slate-700"}`}>
    {children}
  </span>
);

const Section = ({ title, children, className = "" }) => (
  <div className={`border border-slate-200 bg-white ${className}`}>
    <div className="border-b border-slate-200 bg-slate-50 px-3 py-1.5">
      <h3 className="text-[11px] font-black uppercase tracking-wide text-slate-800">{title}</h3>
    </div>
    <div className="p-2.5">{children}</div>
  </div>
);

const Stat = ({ label, value, tone }) => (
  <div className="border border-slate-200 px-2 py-1.5">
    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{label}</p>
    <p className={`text-sm font-black tabular-nums ${tone === "bad" ? "text-red-700" : tone === "warn" ? "text-amber-700" : "text-slate-900"}`}>{value}</p>
  </div>
);

const JOB_STATE = {
  ok: ["OK", "border-emerald-200 bg-emerald-50 text-emerald-700"],
  failing: ["Failing", "border-red-200 bg-red-50 text-red-700"],
  late: ["Late", "border-amber-200 bg-amber-50 text-amber-800"],
  never: ["Not run yet", "border-slate-200 bg-slate-50 text-slate-600"],
  idle: ["Idle", "border-slate-200 bg-slate-50 text-slate-600"], // queued job not used yet
};

const money = (n) => `KES ${Number(n || 0).toLocaleString("en-KE", { maximumFractionDigits: 0 })}`;
const ago = (date) => {
  if (!date) return "never";
  const mins = Math.round((Date.now() - new Date(date).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs} h ago`;
  return `${Math.round(hrs / 24)} days ago`;
};
const uptime = (s = 0) => (s >= 86400 ? `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h` : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 60)}m`);
const pct = (failed, sent) => (failed + sent ? Math.round((failed / (failed + sent)) * 100) : 0);

export default function HealthPanel() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  // The backend now caches this for 15s (it's also read by System Admin Overview) — the mount and
  // the 60s auto-poll are happy to read that cache, but a manual Refresh click should mean it.
  const load = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    try {
      const res = await adminRequests.get("/platform-health", { params: forceRefresh ? { refresh: 1 } : {} });
      setData(res.data);
      setError("");
    } catch (err) {
      setError(getErrorMessage(err, "Could not load platform health"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") load(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  // what needs a human, worst first
  const issues = useMemo(() => computeHealthIssues(data), [data]);

  const s = data?.server;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ListToolbar>
        {data && (issues.length ? issues.map(([tone, text]) => <Chip key={text} tone={tone}>{text}</Chip>) : <Chip tone="good">All systems OK</Chip>)}
        {data && <Chip>Checked {ago(data.generatedAt)} · worker {s?.worker}</Chip>}
        <ListToolbar.Divider />
        <ListToolbar.Button variant="outline" icon={FaRedoAlt} onClick={() => load(true)} disabled={loading}>{loading ? "Checking…" : "Refresh"}</ListToolbar.Button>
      </ListToolbar>

      {error && <div className="border-b border-red-200 bg-red-50 px-3 py-1.5 text-[11px] text-red-700">{error}</div>}

      {data && (
        <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
          <div className="grid grid-cols-1 gap-2.5 xl:grid-cols-2">
            <Section title="Server & Database">
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                <Stat label="Database" value={data.database.ok ? `${Math.round(data.database.pingMs)} ms` : "Down"} tone={data.database.ok ? (data.database.pingMs > 300 ? "warn" : "") : "bad"} />
                <Stat label="Uptime" value={uptime(s.uptimeSeconds)} />
                <Stat label="Memory" value={`${s.memoryMb?.rss} MB`} tone={s.memoryMb?.rss > 1500 ? "warn" : ""} />
                <Stat label="Event loop p99" value={`${Math.round(s.eventLoop?.lastMinuteP99Ms || 0)} ms`} tone={(s.eventLoop?.lastMinuteP99Ms || 0) > (s.eventLoop?.warnAtMs || 200) ? "warn" : ""} />
                <Stat label="Requests / min" value={s.requestsLastMinute?.total ?? 0} />
                <Stat label="Slow requests" value={s.requestsLastMinute?.slow ?? 0} tone={(s.requestsLastMinute?.slow || 0) > 5 ? "warn" : ""} />
                <Stat label="In flight" value={s.inFlight ?? 0} />
                <Stat label="Node" value={s.node} />
              </div>
              {(data.workers?.length || 0) > 1 && (
                <table className="mt-2 w-full table-fixed">
                  <thead>
                    <tr>
                      <th className={TH}>Process</th>
                      <th className={`${TH} w-20 text-right`}>Uptime</th>
                      <th className={`${TH} w-20 text-right`}>Memory</th>
                      <th className={`${TH} w-24 text-right`}>Loop p99</th>
                      <th className={`${TH} w-20 text-right`}>Req/min</th>
                      <th className={`${TH} w-24`}>Reported</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.workers.map((w) => (
                      <tr key={w.worker}>
                        <td className={`${TD} truncate font-mono text-[10px]`}>{w.worker}</td>
                        <td className={NUM}>{uptime(w.uptimeSeconds)}</td>
                        <td className={NUM}>{w.memoryMb?.rss ?? "—"} MB</td>
                        <td className={NUM}>{Math.round(w.eventLoop?.lastMinuteP99Ms || 0)} ms</td>
                        <td className={NUM}>{w.requestsLastMinute?.total ?? 0}</td>
                        <td className={TD}>{ago(w.updatedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Section>

            <Section title="Licences & Security">
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                <Stat label="Active" value={(data.licences.counts.active || 0) + (data.licences.counts.trial || 0)} />
                <Stat label="Grace" value={data.licences.counts.grace || 0} tone={data.licences.counts.grace ? "warn" : ""} />
                <Stat label="Suspended" value={data.licences.counts.suspended || 0} tone={data.licences.counts.suspended ? "bad" : ""} />
                <Stat label="Locked companies" value={data.licences.lockedCompanies} />
                <Stat label="Wrong 2FA codes 24h" value={data.security.last24h?.["auth.2fa_failed"]?.count || 0} tone={(data.security.last24h?.["auth.2fa_failed"]?.count || 0) >= 5 ? "bad" : ""} />
                <Stat label="Recovery codes used 24h" value={data.security.last24h?.["auth.2fa_recovery_used"]?.count || 0} tone={data.security.last24h?.["auth.2fa_recovery_used"] ? "warn" : ""} />
                <Stat label="2FA resets 24h" value={data.security.last24h?.["auth.2fa_reset"]?.count || 0} tone={data.security.last24h?.["auth.2fa_reset"] ? "warn" : ""} />
                <Stat label="View-as sessions 7d" value={data.security.viewAsSessions.length} />
              </div>
              {data.licences.attention.length > 0 && (
                <table className="mt-2 w-full table-fixed">
                  <thead><tr><th className={TH}>Company</th><th className={`${TH} w-24`}>Status</th><th className={TH}>Why</th></tr></thead>
                  <tbody>
                    {data.licences.attention.map((c) => (
                      <tr key={c._id}><td className={`${TD} truncate font-semibold`}>{c.companyName}</td><td className={`${TD} capitalize`}>{c.licence?.status}</td><td className={`${TD} truncate text-slate-600`} title={c.licence?.statusReason}>{c.licence?.statusReason}</td></tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Section>

            <Section title="Scheduled & Background Jobs" className="xl:col-span-2">
              <table className="w-full table-fixed">
                <thead>
                  <tr>
                    <th className={`${TH} w-[26%]`}>Job</th>
                    <th className={`${TH} w-[11%]`}>Schedule</th>
                    <th className={`${TH} w-[13%]`}>Last run</th>
                    <th className={`${TH} w-[8%] text-right`}>Took</th>
                    <th className={`${TH} w-[10%] text-right`}>Runs / failed</th>
                    <th className={`${TH} w-[9%]`}>Status</th>
                    <th className={TH}>Last error</th>
                  </tr>
                </thead>
                <tbody>
                  {data.jobs.length === 0 && <tr><td colSpan={7} className={`${TD} text-slate-500`}>No job has run since this was installed. Jobs report here after their first run.</td></tr>}
                  {data.jobs.map((j) => {
                    const [label, cls] = JOB_STATE[j.state] || JOB_STATE.never;
                    return (
                      <tr key={j.name}>
                        <td className={`${TD} truncate font-semibold`}>{j.name}</td>
                        <td className={`${TD} font-mono text-[10px] text-slate-600`}>{j.schedule}</td>
                        <td className={TD} title={j.lastFinishedAt ? fmtDateTime(j.lastFinishedAt) : ""}>{ago(j.lastFinishedAt)}</td>
                        <td className={NUM}>{j.lastDurationMs >= 1000 ? `${(j.lastDurationMs / 1000).toFixed(1)}s` : `${j.lastDurationMs || 0}ms`}</td>
                        <td className={NUM}>{j.runs} / {j.failures}</td>
                        <td className={TD}><span className={`border px-1 text-[10px] font-bold ${cls}`}>{label}</span></td>
                        <td className={`${TD} truncate text-slate-600`} title={j.lastError}>{j.state === "failing" ? j.lastError : ""}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Section>

            <Section title="SMS & Email Delivery">
              <table className="w-full table-fixed">
                <thead><tr><th className={TH}>Channel</th><th className={`${TH} text-right`}>Sent 24h</th><th className={`${TH} text-right`}>Failed 24h</th><th className={`${TH} text-right`}>Sent 7d</th><th className={`${TH} text-right`}>Failed 7d</th><th className={`${TH} text-right`}>Fail %</th></tr></thead>
                <tbody>
                  {Object.keys(data.messaging.totals).length === 0 && <tr><td colSpan={6} className={`${TD} text-slate-500`}>No messages in the last 7 days.</td></tr>}
                  {Object.entries(data.messaging.totals).map(([ch, t]) => (
                    <tr key={ch}>
                      <td className={`${TD} font-semibold uppercase`}>{ch}</td>
                      <td className={NUM}>{t.sentDay}</td>
                      <td className={`${NUM} ${t.failedDay ? "font-bold text-red-700" : ""}`}>{t.failedDay}</td>
                      <td className={NUM}>{t.sentWeek}</td>
                      <td className={NUM}>{t.failedWeek}</td>
                      <td className={NUM}>{pct(t.failedWeek, t.sentWeek)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {data.messaging.topFailing.length > 0 && (
                <>
                  <p className="mt-2 text-[10px] font-black uppercase tracking-wide text-slate-500">Most failures (7 days)</p>
                  <table className="w-full table-fixed">
                    <tbody>
                      {data.messaging.topFailing.map((r) => (
                        <tr key={`${r.company}-${r.channel}`}>
                          <td className={`${TD} w-[34%] truncate font-semibold`}>{r.company}</td>
                          <td className={`${TD} w-[10%] uppercase`}>{r.channel}</td>
                          <td className={`${NUM} w-[10%]`}>{r.failed}</td>
                          <td className={`${TD} truncate text-slate-600`} title={r.lastError}>{r.lastError || "—"} · {ago(r.lastAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </Section>

            <Section title="Payment Callbacks">
              <table className="w-full table-fixed">
                <thead><tr><th className={TH}>Channel</th><th className={TH}>Last received</th><th className={`${TH} text-right`}>Unmatched 7d</th><th className={`${TH} text-right`}>Amount</th></tr></thead>
                <tbody>
                  {data.payments.map((p) => (
                    <tr key={p.source}>
                      <td className={`${TD} font-semibold`}>{p.source}</td>
                      <td className={TD} title={p.lastReceivedAt ? fmtDateTime(p.lastReceivedAt) : ""}>{ago(p.lastReceivedAt)}</td>
                      <td className={`${NUM} ${p.unmatchedWeek ? "font-bold text-amber-700" : ""}`}>{p.unmatchedWeek}</td>
                      <td className={NUM}>{money(p.unmatchedAmount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {data.payments.some((p) => p.byCompany.length) && (
                <>
                  <p className="mt-2 text-[10px] font-black uppercase tracking-wide text-slate-500">Unmatched by company</p>
                  <table className="w-full table-fixed">
                    <tbody>
                      {data.payments.flatMap((p) => p.byCompany.map((r) => (
                        <tr key={`${p.source}-${r.company}`}>
                          <td className={`${TD} w-[45%] truncate font-semibold`}>{r.company}</td>
                          <td className={`${TD} w-[20%]`}>{p.source}</td>
                          <td className={`${NUM} w-[12%]`}>{r.count}</td>
                          <td className={NUM}>{money(r.amount)}</td>
                        </tr>
                      )))}
                    </tbody>
                  </table>
                </>
              )}
              {data.security.viewAsSessions.length > 0 && (
                <>
                  <p className="mt-2 text-[10px] font-black uppercase tracking-wide text-slate-500">Support view-as sessions (7 days)</p>
                  <ul className="space-y-0.5">
                    {data.security.viewAsSessions.map((v) => (
                      <li key={`${v.at}-${v.company}`} className="truncate text-[11px] text-slate-700" title={v.message}>
                        <span className="font-semibold">{v.company}</span> · {v.message} · {ago(v.at)}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Section>
          </div>
        </div>
      )}
    </div>
  );
}

import { toast } from "react-toastify";

// Tells the user what a POST /communications/send actually did. The server answers 200 even when
// every message failed (e.g. no SMS profile set up), and 202 when a bulk send was queued — so a
// blanket "sent successfully" was wrong in both cases. Returns true when anything went out or was
// queued (the caller may close its form); false when nothing was sent (keep the form open).
export function reportSendResult(res, noun = "message") {
  const plural = (n) => (n === 1 || noun === "SMS" ? noun : `${noun}s`);
  if (res?.queued) {
    toast.success(`Sending to ${res.count || "your"} recipients in the background. Check the log for delivery.`);
    return true;
  }
  const sent = Number(res?.summary?.sentCount || 0);
  const failed = Number(res?.summary?.failedCount || 0);
  if (sent > 0 && failed === 0) {
    toast.success(`${sent} ${plural(sent)} sent.`);
    return true;
  }
  if (sent > 0) {
    toast.warn(`${sent} sent, ${failed} failed. See the Failed list for why.`);
    return true;
  }
  const firstError = Array.isArray(res?.results) ? res.results.find((r) => r.status === "failed")?.message : "";
  toast.error(firstError ? `Not sent: ${firstError}` : `No ${plural(2)} were sent.`);
  return false;
}

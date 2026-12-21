// Shared shape of the Log/Edit Activity form (Activities page + a lead's own panel).
import { localISODateTime } from "../../utils/dates";

export const ACTIVITY_TYPES = ["call", "email", "meeting", "site_visit", "whatsapp", "note", "follow_up"];
export const OUTCOMES       = ["positive", "neutral", "negative", "no_answer", "not_applicable"];
export const ACTIVITY_TYPE_OPTIONS = ACTIVITY_TYPES.map((t) => ({ value: t, label: t.replace(/_/g, " ") }));
export const OUTCOME_OPTIONS       = OUTCOMES.map((o) => ({ value: o, label: o.replace(/_/g, " ") }));

export const blankActivityForm = {
  type: "call", subject: "", notes: "", date: "", durationMinutes: "", outcome: "not_applicable",
  nextAction: "", nextActionDate: "", relatedLead: "", relatedBuyer: "", relatedDeal: "",
};

const idOf = (x) => x?._id || x || "";

/** A blank form timed "now" in the user's own time zone */
export const newActivityForm = () => ({ ...blankActivityForm, date: localISODateTime() });

/** The form for an existing activity. `date` is a moment (local wall time); nextActionDate is a plain date. */
export const activityFormFrom = (act) => ({
  type: act.type, subject: act.subject || "", notes: act.notes || "",
  date: act.date ? localISODateTime(act.date) : "",
  durationMinutes: act.durationMinutes || "",
  outcome: act.outcome || "not_applicable",
  nextAction: act.nextAction || "",
  nextActionDate: act.nextActionDate ? new Date(act.nextActionDate).toISOString().slice(0, 10) : "",
  relatedLead: idOf(act.relatedLead), relatedBuyer: idOf(act.relatedBuyer), relatedDeal: idOf(act.relatedDeal),
});

/** What goes to the server: the activity's moment as a real UTC instant, so the server's own zone never matters */
export const activityPayload = (form) => {
  const at = form.date ? new Date(form.date) : null;
  return { ...form, date: at && !Number.isNaN(at.getTime()) ? at.toISOString() : form.date };
};

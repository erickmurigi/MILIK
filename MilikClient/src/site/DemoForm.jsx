
import { useEffect, useState } from "react";
import { API_BASE as API_URL, WHATSAPP_URL, PHONE_DISPLAY, REQUESTABLE } from "./config";


// Posts to the existing public lead endpoint (POST /api/trial), which validates,
// rate-limits, emails the team and syncs the request into the Sales CRM.
export default function DemoForm() {
  // ?app=<key> from a product page preselects that app (read client-side: the page is static).
  const [preselect, setPreselect] = useState(null);
  useEffect(() => { setPreselect(new URLSearchParams(window.location.search).get("app")); }, []);
  const [state, setState] = useState("idle"); // idle | sending | done | error
  const [error, setError] = useState("");

  async function onSubmit(e) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const body = {
      name: fd.get("name"),
      email: fd.get("email"),
      phone: fd.get("phone"),
      company: fd.get("company"),
      city: fd.get("city"),
      notes: fd.get("notes"),
      modules: fd.getAll("modules"),
      source: "website",
      page: typeof window !== "undefined" ? window.location.pathname : "",
    };
    setState("sending");
    setError("");
    try {
      const res = await fetch(`${API_URL}/trial`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success === false) throw new Error(data.message || "We could not send your request.");
      setState("done");
    } catch (err) {
      setError(err.message || "We could not send your request.");
      setState("error");
    }
  }

  if (state === "done") {
    return (
      <div className="formDone" role="status">
        <h2>Request received.</h2>
        <p>We will call you to set up your demo. To talk sooner, WhatsApp us on {PHONE_DISPLAY}.</p>
        <a className="btn" href={WHATSAPP_URL}>Chat on WhatsApp</a>
      </div>
    );
  }

  return (
    <form className="form" onSubmit={onSubmit} noValidate={false}>
      <div className="row2">
        <label>Full name<input name="name" required minLength={3} autoComplete="name" /></label>
        <label>Business name<input name="company" autoComplete="organization" /></label>
      </div>
      <div className="row2">
        <label>Phone<input name="phone" type="tel" required inputMode="tel" autoComplete="tel" placeholder="07XX XXX XXX" /></label>
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
      </div>
      <label>Town<input name="city" autoComplete="address-level2" placeholder="e.g. Nairobi, Kiambu, Mombasa" /></label>
      <fieldset>
        <legend>Which apps do you need?</legend>
        <div className="checks" key={preselect || "none"}>
          {REQUESTABLE.map((a) => (
            <label key={a.key} className="check">
              <input type="checkbox" name="modules" value={a.key} defaultChecked={preselect === a.key} />
              {a.name}
            </label>
          ))}
        </div>
        <p className="hint">Accounting and Listings come included.</p>
      </fieldset>
      <label>Anything we should know?<textarea name="notes" rows={3} placeholder="e.g. 120 units across 4 landlords, paybill already set up" /></label>
      {state === "error" ? <p className="err" role="alert">{error} You can also WhatsApp us on {PHONE_DISPLAY}.</p> : null}
      <button className="btn big" type="submit" disabled={state === "sending"}>{state === "sending" ? "Sending…" : "Book my free demo"}</button>
    </form>
  );
}

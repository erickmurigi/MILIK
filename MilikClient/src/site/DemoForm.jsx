import { useEffect, useRef } from "react";
import { API_BASE as API_URL, WHATSAPP_URL, PHONE_DISPLAY, REQUESTABLE } from "./config";
import { wireDemoForm } from "./wireDemoForm";

// Posts to the existing public lead endpoint (POST /api/trial), which validates,
// rate-limits, emails the team and syncs the request into the Sales CRM.
// app: the app ticked by default (a landing page passes its own), unless ?app= names another.
// hint: the example in "Anything we should know?", in that visitor's own terms.
export default function DemoForm({ app, hint = "e.g. 120 units across 4 landlords, paybill already set up" }) {
  const form = useRef(null);
  useEffect(() => wireDemoForm(form.current), []);

  return (
    <div>
      <div className="formDone" role="status" data-done hidden>
        <h2>Request received.</h2>
        <p>We will call you to set up your demo. To talk sooner, WhatsApp us on {PHONE_DISPLAY}.</p>
        <a className="btn" href={WHATSAPP_URL}>Chat on WhatsApp</a>
      </div>
      <form ref={form} className="form" method="post" data-demo data-api={`${API_URL}/trial`} data-app={app || undefined}>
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
          <div className="checks">
            {REQUESTABLE.map((a) => (
              <label key={a.key} className="check">
                <input type="checkbox" name="modules" value={a.key} />
                {a.name}
              </label>
            ))}
          </div>
          <p className="hint">Accounting and Listings come included.</p>
        </fieldset>
        <label>Anything we should know?<textarea name="notes" rows={3} placeholder={hint} /></label>
        <p className="err" role="alert" data-error hidden><span />{" "}You can also WhatsApp us on {PHONE_DISPLAY}.</p>
        <button className="btn big" type="submit">Book my free demo</button>
      </form>
    </div>
  );
}

// What the demo form does: pick the app named in ?app=, send the request, show the result.
// Plain browser code with nothing imported, because the finished contact page runs it without the rest of
// Milik (scripts/prerenderSite.mjs copies this function into the page). DemoForm.jsx uses the same one.
export function wireDemoForm(form) {
  const done = form.parentNode.querySelector("[data-done]");
  const error = form.querySelector("[data-error]");
  const button = form.querySelector("button[type=submit]");
  const label = button.textContent;

  // ?app= from a product page, else the page's own app (a landing page sets data-app)
  const wanted = new URLSearchParams(location.search).get("app") || form.dataset.app;
  form.querySelectorAll("input[name=modules]").forEach((box) => { if (box.value === wanted) box.checked = true; });

  const onSubmit = async (e) => {
    e.preventDefault();
    const data = new FormData(form);
    const body = { modules: data.getAll("modules"), source: "website", page: location.pathname };
    ["name", "email", "phone", "company", "city", "notes"].forEach((field) => { body[field] = data.get(field); });
    // where this visitor first came from (src/site/tracking.js), so the request says which ad or search it was
    try { body.visit = JSON.parse(localStorage.getItem("milik_visit_source") || "null") || undefined; } catch { /* none */ }
    button.disabled = true;
    button.textContent = "Sending…";
    error.hidden = true;
    try {
      const res = await fetch(form.dataset.api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const reply = await res.json().catch(() => ({}));
      if (!res.ok || reply.success === false) throw new Error(reply.message || "We could not send your request.");
      // The thank-you page is where ads count the request (once: tracking.js clears the flag), and it
      // greets the person by name. If it can't be opened, the message here still shows.
      try {
        sessionStorage.setItem("milik_lead_sent", "1");
        sessionStorage.setItem("milik_lead_name", String(body.name || "").trim().split(/\s+/)[0].slice(0, 40));
      } catch { /* storage blocked */ }
      form.hidden = true;
      done.hidden = false;
      location.assign("/thank-you");
      return;
    } catch (err) {
      error.firstChild.textContent = err.message || "We could not send your request.";
      error.hidden = false;
    }
    button.disabled = false;
    button.textContent = label;
  };
  form.addEventListener("submit", onSubmit);
  return () => form.removeEventListener("submit", onSubmit);
}

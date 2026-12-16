// What the demo form does: pick the app named in ?app=, send the request, show the result.
// Plain browser code with nothing imported, because the finished contact page runs it without the rest of
// Milik (scripts/prerenderSite.mjs copies this function into the page). DemoForm.jsx uses the same one.
export function wireDemoForm(form) {
  const done = form.parentNode.querySelector("[data-done]");
  const error = form.querySelector("[data-error]");
  const button = form.querySelector("button[type=submit]");
  const label = button.textContent;

  const wanted = new URLSearchParams(location.search).get("app");
  form.querySelectorAll("input[name=modules]").forEach((box) => { if (box.value === wanted) box.checked = true; });

  const onSubmit = async (e) => {
    e.preventDefault();
    const data = new FormData(form);
    const body = { modules: data.getAll("modules"), source: "website", page: location.pathname };
    ["name", "email", "phone", "company", "city", "notes"].forEach((field) => { body[field] = data.get(field); });
    button.disabled = true;
    button.textContent = "Sending…";
    error.hidden = true;
    try {
      const res = await fetch(form.dataset.api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const reply = await res.json().catch(() => ({}));
      if (!res.ok || reply.success === false) throw new Error(reply.message || "We could not send your request.");
      form.hidden = true;
      done.hidden = false;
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

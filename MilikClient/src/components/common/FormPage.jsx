import React from "react";

/**
 * The full-page form frame: a scrolling body of sections, an optional summary column on the right
 * (sticks while you scroll; drops under the form on narrow screens) and the Cancel / Save bar fixed
 * at the bottom. Put it inside the module's shell.
 *
 * formId    — id of the <form>, so footer buttons can submit it with form={formId}
 * onSubmit  — the form's submit handler
 * side      — optional summary panel (totals, balances, previews)
 * footer    — the footer buttons, right-aligned
 * footerLeft— optional note at the left of the footer
 * embedded  — opened over another form by "+ Add new …" (components/common/QuickCreate.jsx): the page
 *             fills the quick-create panel, and the form's Save / Cancel call its onSaved / onCancel
 *             instead of navigating, so the form underneath keeps everything typed in it
 */
const FormPage = ({ formId, onSubmit, side, footer, footerLeft, embedded = false, children }) => (
  <div className={`flex h-full min-h-0 flex-col overflow-hidden bg-slate-50 ${embedded ? "border border-slate-300" : "border border-slate-200"}`}>
    <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
      <form id={formId} onSubmit={onSubmit} noValidate className={side ? "grid items-start gap-2.5 xl:grid-cols-[minmax(0,1fr)_300px]" : "space-y-2.5"}>
        {side ? (
          <>
            <div className="min-w-0 space-y-2.5">{children}</div>
            <aside className="space-y-2.5 xl:sticky xl:top-0">{side}</aside>
          </>
        ) : children}
      </form>
    </div>
    <div className="flex flex-shrink-0 items-center gap-2 border-t border-slate-200 bg-white px-3 py-2">
      <div className="min-w-0 flex-1 truncate text-[11px] text-slate-600">{footerLeft}</div>
      <div className="flex items-center gap-2">{footer}</div>
    </div>
  </div>
);

export default FormPage;

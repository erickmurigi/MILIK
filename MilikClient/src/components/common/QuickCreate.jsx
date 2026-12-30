// "+ Add new …" from inside a dropdown: opens the record's NORMAL blank form over the page you are on (so
// nothing you typed there is lost), and when it saves, refreshes that list and selects the new record.
//
//   const quick = useQuickCreate(REGISTRY);
//   <AppSelect … onCreate={() => quick.open("supplier", { onCreated: (rec) => set("supplier", rec._id) })} createLabel="Add new supplier" />
//   {quick.element}
//
// A registry maps a kind to how its form is shown:
//   { title, page?: true, invalidate: [queryKey, …], render: ({ onSaved, onCancel }) => JSX }
//   page: a full-page form (FormPage with embedded) — shown in a large slide-over panel.
//   Without page the form brings its own Modal (small setup forms such as categories).
// The overlay is portalled and stops submit, key and click events, so the inner form never submits
// (or closes) the form or modal beneath it.
import React, { Suspense, useCallback, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import QuickCreatePanel, { QuickCreateLoading as Loading } from "./QuickCreatePanel";

const stop = (e) => e.stopPropagation();

export const useQuickCreate = (registry) => {
  const queryClient = useQueryClient();
  const [req, setReq] = useState(null); // { kind, onCreated }
  const open = useCallback((kind, { onCreated } = {}) => setReq({ kind, onCreated }), []);
  const cancel = useCallback(() => setReq(null), []);

  const entry = req ? registry[req.kind] : null;
  let element = null;
  if (entry) {
    const onSaved = async (record) => {
      // refresh the lists that show this kind first, so the new record is there when it's selected
      await Promise.all((entry.invalidate || []).map((queryKey) => queryClient.invalidateQueries({ queryKey })));
      req.onCreated?.(record);
      setReq(null);
    };
    const form = entry.render({ onSaved, onCancel: cancel });
    element = createPortal(
      <div className="relative z-[140]" onSubmit={stop} onKeyDown={stop} onClick={stop}>
        {entry.page
          ? <QuickCreatePanel title={entry.title} onClose={cancel}><Suspense fallback={<Loading />}>{form}</Suspense></QuickCreatePanel>
          : <Suspense fallback={null}>{form}</Suspense>}
      </div>,
      document.body,
    );
  }
  return { open, element };
};

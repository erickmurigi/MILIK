import { useCallback, useRef } from "react";
import { useTabState } from "./useTabState";
import useDraftState from "./useDraftState";

/**
 * A pop-up form that survives a tab switch and a refresh (the standard for every create / edit modal):
 * which form is open is tab memory, what was typed is a draft (per user + company, secrets never kept).
 *
 *   const edit = useFormModal("/carwash/customers", "edit", { name: "", phone: "" });
 *   edit.open(row, { name: row.name, phone: row.phone })   // edit a record
 *   edit.open()                                             // new record, blank form
 *   {edit.isOpen && <Modal onClose={edit.close}> <DraftNotice draft={edit.draft} /> … }
 *   edit.form / edit.setForm;  on save success: edit.close()
 *
 * ns = the page route; name = which form on the page. target is "new" or the record being edited.
 * Coming back to the tab reopens the form with what was typed; after a refresh the form is closed but
 * opening it again brings the draft back ("Draft restored · Discard"). close() drops the draft.
 */
export default function useFormModal(ns, name, empty) {
  const emptyRef = useRef(empty);
  emptyRef.current = empty;
  const blank = () => (typeof emptyRef.current === "function" ? emptyRef.current() : emptyRef.current);

  const [target, setTarget] = useTabState(`${ns}:${name}`, null);
  const id = target == null ? null : target === "new" ? "new" : String(target?._id ?? target?.id ?? target);
  const [form, setForm, draft] = useDraftState(`${ns}:${name}:${id || "closed"}`, empty, { enabled: id !== null });

  const { load, clear } = draft;
  const open = useCallback((record = "new", value) => {
    setTarget(record || "new");
    load(value ?? blank()); // blank reads the latest empty form through a ref
  }, [setTarget, load]);
  const close = useCallback(() => { clear(); setTarget(null); }, [clear, setTarget]);

  return {
    target,
    record: target && target !== "new" ? target : null,
    isOpen: id !== null,
    isNew: target === "new",
    form, setForm, draft, open, close,
  };
}

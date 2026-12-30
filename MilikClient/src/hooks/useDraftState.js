import { useCallback, useEffect, useRef, useState } from "react";
import { readDraft, writeDraft, clearDraft } from "../utils/draftStore";
import { markDirty } from "../utils/unsavedChanges";

/**
 * Form state that survives a tab switch and a refresh (the standard for every form).
 *   const [form, setForm, draft] = useDraftState("inv-product:new", emptyForm);
 *   <DraftNotice draft={draft} />            // "Draft restored · Discard"
 *   on save / cancel: draft.clear()
 *   opening an edit form: draft.load(recordAsForm)  (not saved as a draft until the user types)
 * key: unique per page and record, e.g. `cw-job:new`, `tenant:${id}:edit`.
 * enabled=false (e.g. while an edit form waits for its record) neither reads nor writes.
 * Typing is saved 400 ms after it stops; a restored draft marks the tab as having unsaved changes.
 */
export default function useDraftState(key, initial, { enabled = true } = {}) {
  const [restored, setRestored] = useState(false);
  const [value, setValue] = useState(() => {
    const saved = enabled ? readDraft(key) : null;
    return saved ?? (typeof initial === "function" ? initial() : initial);
  });
  const touched = useRef(false);

  // a draft that came back: say so, and mark the tab as holding unsaved work
  useEffect(() => {
    if (!enabled) return;
    const saved = readDraft(key);
    if (saved) {
      // reading storage is the documented exception: an edit form turns enabled once its record loads,
      // and the draft then wins over the record
      setValue(saved);
      setRestored(true);
      markDirty(window.location.pathname, null, document.title.split(" | ")[0]);
    }
  }, [key, enabled]);

  useEffect(() => {
    if (!enabled || !touched.current) return undefined;
    const t = setTimeout(() => writeDraft(key, value), 400);
    return () => clearTimeout(t);
  }, [key, value, enabled]);

  const set = useCallback((next) => { touched.current = true; setValue(next); }, []);
  const clear = useCallback(() => { clearDraft(key); touched.current = false; setRestored(false); }, [key]);
  const discard = useCallback(() => {
    clearDraft(key);
    touched.current = false;
    setRestored(false);
    setValue(typeof initial === "function" ? initial() : initial);
    // the initial is the caller's blank form, read only when discarding
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // fill the form without counting it as typing (e.g. an edit form loading its record): a saved draft wins
  const load = useCallback((next) => {
    touched.current = false;
    setRestored(false);
    setValue(next);
  }, []);

  return [value, set, { restored, clear, discard, load }];
}

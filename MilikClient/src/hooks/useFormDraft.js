import { useCallback } from "react";
import { readDraft as read, writeDraft as write, clearDraft as clear } from "../utils/draftStore";

// Kept for the pages already using it; drafts now go through utils/draftStore (per user + company,
// cleared on logout, secrets never stored). New pages use hooks/useDraftState.
export const readDraft = (key) => read(key);
export const writeDraft = (key, data) => write(key, data);
export const clearDraft = (key) => clear(key);

export const useFormDraft = (key) => {
  const r = useCallback(() => read(key), [key]);
  const w = useCallback((data) => write(key, data), [key]);
  const c = useCallback(() => clear(key), [key]);
  return { read: r, write: w, clear: c };
};

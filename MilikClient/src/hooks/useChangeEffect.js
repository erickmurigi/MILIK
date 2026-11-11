import { useEffect, useRef } from "react";

// useEffect that skips the mount run and fires only when a dependency actually changes.
// For "filters changed → back to page 1" resets: a plain useEffect also ran on every mount, so a
// tab revisit (which remounts the page) threw away the remembered page. Compares against the
// previous deps rather than a mounted flag so StrictMode's double mount doesn't count as a change.
export function useChangeEffect(effect, deps) {
  const prevRef = useRef(deps);
  useEffect(() => {
    const prev = prevRef.current;
    if (prev.length === deps.length && deps.every((d, i) => Object.is(d, prev[i]))) return;
    prevRef.current = deps;
    return effect();
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
}

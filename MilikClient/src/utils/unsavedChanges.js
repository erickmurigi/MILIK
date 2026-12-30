import { useContext, useEffect, useSyncExternalStore } from "react";
import { UNSAFE_NavigationContext } from "react-router-dom";
import { useConfirm } from "../context/ConfirmContext";
import { clearDraftsForPaths, pathHasDraft } from "./draftStore";

// Pages (by pathname) holding edits that were not saved. An edit is user input inside a <form>
// (or a [data-dirty-track] block) on the page; filter forms and lookups don't count (see editSource).
// It clears when a write succeeds (requestMethods), the form leaves the page (a modal closed), the
// page is left (its form state goes with it), a leave is confirmed, or on logout.
const entries = new Map(); // path -> { label, sources: Set<Element> }
const listeners = new Set();
let confirmHandler = null;
let pendingConfirm = null;

const onBeforeUnload = (event) => {
  event.preventDefault();
  event.returnValue = "";
};

const emit = () => {
  if (entries.size) window.addEventListener("beforeunload", onBeforeUnload);
  else window.removeEventListener("beforeunload", onBeforeUnload);
  listeners.forEach((fn) => fn());
};

const currentPath = () => window.location.pathname;

export const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
export const isDirty = (path = currentPath()) => entries.has(path);
export const dirtyPaths = () => [...entries.keys()];

export const markDirty = (path, source = null, label = "") => {
  const entry = entries.get(path);
  if (entry) {
    if (source) entry.sources.add(source);
    return;
  }
  entries.set(path, { label, sources: new Set(source ? [source] : []) });
  emit();
};

export const clearDirty = (...paths) => {
  let changed = false;
  for (const path of paths) changed = entries.delete(path) || changed;
  if (changed) emit();
};

export const clearAllDirty = () => {
  if (!entries.size) return;
  entries.clear();
  emit();
};

/** For the tab dot: re-renders only when this path turns dirty/clean. */
export const useIsDirty = (path) => useSyncExternalStore(subscribe, () => entries.has(path));

/**
 * Resolves true when it is fine to leave the given pages (default: the one on screen): none of them
 * is dirty, or the user chose to discard — their dirty flags are then cleared.
 */
export const confirmLeave = (paths = [currentPath()]) => {
  const dirty = paths.filter((path) => entries.has(path));
  if (!dirty.length) return Promise.resolve(true);
  if (pendingConfirm) return pendingConfirm;
  const labels = [...new Set(dirty.map((path) => entries.get(path).label || path))].join(", ");
  const message = `You have unsaved changes on ${labels}. Leave without saving?`;
  pendingConfirm = Promise.resolve(
    confirmHandler
      ? confirmHandler({ title: "Unsaved changes", message, confirmText: "Leave", cancelText: "Stay", isDangerous: true })
      : window.confirm(message)
  )
    .then((ok) => {
      if (ok) { clearDirty(...dirty); clearDraftsForPaths(...dirty); } // "Leave" = discard: its kept draft goes too
      return Boolean(ok);
    })
    .finally(() => { pendingConfirm = null; });
  return pendingConfirm;
};

// Filter/search forms submit with one of these; their inputs are never "unsaved changes".
const FILTER_SUBMIT = /^\s*(search|apply|filter|run|go|view|show|load|refresh|find)\b/i;
const formIsFilter = new WeakMap();
const isFilterForm = (form) => {
  let verdict = formIsFilter.get(form);
  if (verdict === undefined) {
    const submit = form.querySelector("button[type='submit'], input[type='submit']")
      || [...form.querySelectorAll("button:not([type])")].pop();
    verdict = form.matches("[role='search']")
      || Boolean(form.querySelector(".filter-bar"))
      || Boolean(submit && FILTER_SUBMIT.test(submit.textContent || submit.value || ""));
    formIsFilter.set(form, verdict);
  }
  return verdict;
};

// The block an input event counts against, or null when it isn't an edit worth guarding.
const editSource = (el) => {
  if (!(el instanceof Element) || el.closest("[data-no-dirty], .filter-bar, [role='search']")) return null;
  if (el.type === "search" || /^search/i.test(el.getAttribute("placeholder") || "")) return null;
  const tracked = el.closest("[data-dirty-track]");
  if (tracked) return tracked;
  const form = el.form || el.closest("form");
  return form && !isFilterForm(form) ? form : null;
};

const pageLabel = () => document.title.split(" | ")[0];

// While the page on screen is dirty: forget forms that left the DOM (a modal closed unsaved).
const watchDetached = (root, path) => {
  let observer = null;
  const sync = () => {
    const entry = entries.get(path);
    if (entry?.sources.size && !observer) {
      observer = new MutationObserver(() => {
        const current = entries.get(path);
        if (!current || currentPath() !== path) return;
        for (const el of current.sources) if (!el.isConnected) current.sources.delete(el);
        if (!current.sources.size) clearDirty(path);
      });
      observer.observe(root, { childList: true, subtree: true });
    } else if (!entry?.sources.size && observer) {
      observer.disconnect();
      observer = null;
    }
  };
  const unsubscribe = subscribe(sync);
  sync();
  return () => { unsubscribe(); observer?.disconnect(); };
};

// Every navigate()/<Link> goes through the router's navigator: leaving a dirty page asks first.
const GUARDED = Symbol("unsavedGuard");
const guardNavigator = (navigator) => {
  if (!navigator || navigator[GUARDED]) return undefined;
  const { push, replace, go } = navigator;
  const leaves = (to) => {
    const from = currentPath();
    // a page that keeps a draft loses nothing by being left: it comes back as it was
    if (!entries.has(from) || pathHasDraft(from)) return false;
    if (to === undefined) return true;
    const target = typeof to === "string" ? new URL(to, window.location.href).pathname : to?.pathname;
    return target != null && target !== from;
  };
  const wrap = (original, hasTarget) => (...args) => {
    if (!leaves(hasTarget ? args[0] : undefined)) return original.apply(navigator, args);
    confirmLeave().then((ok) => { if (ok) original.apply(navigator, args); });
    return undefined;
  };
  Object.assign(navigator, { push: wrap(push, true), replace: wrap(replace, true), go: wrap(go, false), [GUARDED]: true });
  return () => Object.assign(navigator, { push, replace, go, [GUARDED]: false });
};

/** Mounted once by the app chrome around the page content (rootRef). */
export const useUnsavedChangesGuard = (rootRef, pathname) => {
  const confirm = useConfirm();
  const { navigator } = useContext(UNSAFE_NavigationContext);

  useEffect(() => {
    confirmHandler = confirm;
    return () => { if (confirmHandler === confirm) confirmHandler = null; };
  }, [confirm]);

  useEffect(() => guardNavigator(navigator), [navigator]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    const onEdit = (event) => {
      if (!event.isTrusted) return;
      const source = editSource(event.target);
      if (source) markDirty(pathname, source, pageLabel());
    };
    // custom pickers (AppSelect…) aren't native inputs: they announce a user's choice with "milik:edit"
    const onPick = (event) => {
      const source = editSource(event.target);
      if (source) markDirty(pathname, source, pageLabel());
    };
    root.addEventListener("input", onEdit);
    root.addEventListener("change", onEdit);
    root.addEventListener("milik:edit", onPick);
    const stopWatching = watchDetached(root, pathname);
    return () => {
      root.removeEventListener("input", onEdit);
      root.removeEventListener("change", onEdit);
      root.removeEventListener("milik:edit", onPick);
      stopWatching();
      // the page's form state leaves with it, unless it kept a draft: then the tab still shows unsaved work
      if (!pathHasDraft(pathname)) clearDirty(pathname);
    };
  }, [rootRef, pathname]);
};

/** For custom pickers: tell the guard a user changed a value inside `el` (counts like typing in a form). */
export const announceEdit = (el) => {
  if (el instanceof Element) el.dispatchEvent(new CustomEvent("milik:edit", { bubbles: true }));
};

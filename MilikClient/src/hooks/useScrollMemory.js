import { useEffect, useRef } from "react";
import { getTabCache, setTabCache } from "./useTabState";

// Each tab's scroll positions — the window and any scroll container inside the page content — kept in
// the per-company tab cache ("<route>:__scroll", dropped with the tab) and put back when the tab is
// shown again. Restoring waits for the content to grow tall enough (rows arrive async), gives up after
// RESTORE_MS, and stops as soon as the user scrolls, clicks or types.
const RESTORE_MS = 1000;
const WINDOW = "window";
const USER_INPUT = ["wheel", "touchstart", "keydown", "mousedown"];
const cacheKey = (path) => `${path}:__scroll`;

// Where a container sits in the content: its data-scroll-key (+ which one of that key), else its
// child-index path. Containers keep their spot, so the description is computed once per element.
const descriptions = new WeakMap();
const describe = (root, el) => {
  let desc = descriptions.get(el);
  if (desc) return desc;
  const key = el.getAttribute("data-scroll-key");
  if (key) {
    desc = `k:${key}#${[...root.querySelectorAll(`[data-scroll-key="${CSS.escape(key)}"]`)].indexOf(el)}`;
  } else {
    const steps = [];
    for (let node = el; node !== root; node = node.parentElement) steps.push([...node.parentElement.children].indexOf(node));
    desc = `p:${steps.reverse().join(".")}`;
  }
  descriptions.set(el, desc);
  return desc;
};

const resolve = (root, desc) => {
  if (desc.startsWith("k:")) {
    const at = desc.lastIndexOf("#");
    return root.querySelectorAll(`[data-scroll-key="${CSS.escape(desc.slice(2, at))}"]`)[Number(desc.slice(at + 1))] || null;
  }
  let node = root;
  for (const index of desc.slice(2).split(".")) {
    node = node?.children[Number(index)];
    if (!node) return null;
  }
  return node;
};

// Puts one saved position back once its container can scroll that far; false = not yet.
const restoreOne = (root, desc, pos) => {
  if (desc === WINDOW) {
    const doc = document.documentElement;
    if (doc.scrollHeight - window.innerHeight < pos.top - 1) return false;
    window.scrollTo(pos.left, pos.top);
    return true;
  }
  const el = resolve(root, desc);
  if (!el || (pos.cls !== undefined && el.className !== pos.cls)) return false;
  if (el.scrollHeight - el.clientHeight < pos.top - 1 || el.scrollWidth - el.clientWidth < pos.left - 1) return false;
  el.scrollTop = pos.top;
  el.scrollLeft = pos.left;
  return true;
};

export function useScrollMemory(rootRef, pathname, companyKey) {
  const restoringRef = useRef(false);

  // Record (rAF-batched, no re-renders) whatever scrolls under the content, for the page on screen.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    const pending = new Set();
    let raf = 0;
    const flush = () => {
      raf = 0;
      const key = cacheKey(pathname);
      let saved = getTabCache(key);
      if (!saved) setTabCache(key, (saved = {}));
      for (const el of pending) {
        if (el === WINDOW) saved[WINDOW] = { top: window.scrollY, left: window.scrollX };
        else if (el.isConnected) {
          const desc = describe(root, el);
          saved[desc] = { top: el.scrollTop, left: el.scrollLeft, ...(desc.startsWith("p:") && { cls: el.className }) };
        }
      }
      pending.clear();
    };
    const onScroll = (event) => {
      if (restoringRef.current) return;
      const target = event.target === document ? WINDOW : event.target;
      if (target !== WINDOW && !root.contains(target)) return;
      pending.add(target);
      if (!raf) raf = requestAnimationFrame(flush);
    };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener("scroll", onScroll, { capture: true });
      if (raf) cancelAnimationFrame(raf);
    };
  }, [rootRef, pathname]);

  // Restore when a route (or the same route under another company) comes on screen.
  useEffect(() => {
    const root = rootRef.current;
    const saved = root && getTabCache(cacheKey(pathname));
    if (!saved) return undefined;
    const targets = Object.entries(saved).filter(([, pos]) => pos.top > 0 || pos.left > 0);
    if (!targets.length) return undefined;
    const started = performance.now();
    let raf = 0;
    const stop = () => {
      restoringRef.current = false;
      cancelAnimationFrame(raf);
      USER_INPUT.forEach((type) => window.removeEventListener(type, stop, true));
    };
    const step = () => {
      for (let i = targets.length - 1; i >= 0; i -= 1) {
        if (restoreOne(root, targets[i][0], targets[i][1])) targets.splice(i, 1);
      }
      if (!targets.length || performance.now() - started > RESTORE_MS) stop();
      else raf = requestAnimationFrame(step);
    };
    restoringRef.current = true;
    USER_INPUT.forEach((type) => window.addEventListener(type, stop, { capture: true, passive: true }));
    raf = requestAnimationFrame(step);
    return stop;
  }, [rootRef, pathname, companyKey]);
}

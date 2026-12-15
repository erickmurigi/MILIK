import { useEffect, useState } from "react";

// true at Tailwind's `sm:` breakpoint and up. Lets a list page mount only ONE of its layouts
// (mobile cards or desktop table) instead of rendering both and hiding one with CSS.
const QUERY = "(min-width: 640px)";

export function useIsDesktop() {
  const [isDesktop, setIsDesktop] = useState(() => typeof window !== "undefined" && window.matchMedia(QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(QUERY);
    const handler = (e) => setIsDesktop(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);
  return isDesktop;
}

export default useIsDesktop;

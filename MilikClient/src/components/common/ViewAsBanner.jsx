// Shown on every page while a Milik admin is viewing as a user: who, read-only, time left, End.
import { useEffect, useRef, useState } from "react";
import { FaEye } from "react-icons/fa";
import { toast } from "react-toastify";
import { endViewAsSession, getViewAsInfo } from "../../utils/viewAsSession";

export default function ViewAsBanner() {
  const [info] = useState(() => getViewAsInfo());
  const [now, setNow] = useState(() => Date.now());
  const [ending, setEnding] = useState(false);
  const expiredHandled = useRef(false);

  // a message left by the previous page (session ended / expired)
  useEffect(() => {
    try {
      const notice = sessionStorage.getItem("milik_view_as_notice");
      if (notice) {
        sessionStorage.removeItem("milik_view_as_notice");
        toast.info(notice);
      }
    } catch {
      // storage blocked
    }
  }, []);

  useEffect(() => {
    if (!info) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [info]);

  const expired = Boolean(info?.expiresAt) && now >= info.expiresAt;
  useEffect(() => {
    if (expired && !expiredHandled.current) {
      expiredHandled.current = true;
      endViewAsSession("The 30-minute view-as session ended.");
    }
  }, [expired]);

  if (!info) return null;
  const minutesLeft = Math.max(0, Math.ceil((info.expiresAt - now) / 60000));

  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[9999] flex justify-center">
      <div className="pointer-events-auto flex items-center gap-2 bg-[#F85A00] px-3 py-1 text-[11px] font-bold text-white shadow-md">
        <FaEye />
        <span>
          Viewing as {info.name}{info.email ? ` (${info.email})` : ""} · read-only · {minutesLeft} min left
        </span>
        <button
          type="button"
          disabled={ending}
          onClick={() => { setEnding(true); endViewAsSession("You're back in your own Milik admin session."); }}
          className="ml-1 border border-white/70 bg-white px-2 py-0.5 text-[11px] font-black text-[#0B3B2E] hover:bg-orange-50 disabled:opacity-60"
        >
          {ending ? "Ending…" : "End"}
        </button>
      </div>
    </div>
  );
}

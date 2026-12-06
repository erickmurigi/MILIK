// Live greeting, time and date for the login page's brand panel, so an idle screen after an inactivity
// sign-out still shows something useful. Hours and minutes only; its own component re-checks every 10
// seconds (so the minute changes on time), and the timer stops while the browser tab is hidden.
import { useEffect, useState } from "react";

const timeFormat = new Intl.DateTimeFormat("en-KE", { hour: "2-digit", minute: "2-digit" });
const dateFormat = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

const greetingFor = (date) => {
  const h = date.getHours();
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
};

export default function LoginClock({ align = "center" }) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let timer = null;
    const start = () => {
      if (timer) return;
      setNow(new Date());
      timer = setInterval(() => setNow(new Date()), 10_000);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => (document.visibilityState === "visible" ? start() : stop());
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const left = align === "left";
  return (
    <div className={`select-none ${left ? "text-left" : "text-center"}`} aria-live="off">
      <p className="text-xs font-bold uppercase tracking-[0.22em] text-[#F85A00]">{greetingFor(now)}</p>
      <p className="mt-3 text-6xl font-black tabular-nums leading-none tracking-tight text-white xl:text-7xl">{timeFormat.format(now)}</p>
      <p className="mt-4 text-base font-semibold text-emerald-100/75 xl:text-lg">{dateFormat.format(now)}</p>
      <div className={`mt-6 h-1 w-12 bg-[#F85A00] ${left ? "" : "mx-auto"}`} />
    </div>
  );
}

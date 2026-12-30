// Live refresh: when anyone in the company saves something, the server sends "data:changed"
// (MilikApi/utils/liveChanges.js). The list on screen and any React Query data refetch quietly, so two
// people working on the same records see each other's changes without pressing Refresh.
//   • Only the page on screen refetches (other tabs refetch when opened: their cache is now stale).
//   • A burst of saves is one refetch; a hidden browser tab waits until it's looked at again.
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import useSocket from "./socketService";
import { bumpDataVersion } from "./dataVersion";

const listeners = new Set();
/** usePagedList (and any page with its own loading) subscribes: called once per burst of changes. */
export const onLiveChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

const DEBOUNCE_MS = 800;
let timer = null;
let waitingForVisible = false;

const runRefresh = (queryClient) => {
  timer = null;
  if (document.hidden) {
    if (!waitingForVisible) {
      waitingForVisible = true;
      const onVisible = () => {
        if (document.hidden) return;
        document.removeEventListener("visibilitychange", onVisible);
        waitingForVisible = false;
        runRefresh(queryClient);
      };
      document.addEventListener("visibilitychange", onVisible);
    }
    return;
  }
  bumpDataVersion(); // every cached list is now stale: the next visit refetches
  queryClient.invalidateQueries({ refetchType: "active" }); // what's on screen refetches now
  listeners.forEach((fn) => { try { fn(); } catch { /* one page's refresh never stops the others */ } });
};

/** Mounted once by the app chrome. */
export const useLiveRefresh = (companyId, userId) => {
  const socket = useSocket();
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!socket || !companyId) return undefined;
    // the socket joins the user's home company; a user working in another company asks to join it
    const join = () => socket.emit("joinCompany", { companyId, userId });
    if (socket.connected) join();
    socket.on("connect", join);
    const onChanged = (msg) => {
      if (msg?.company && String(msg.company) !== String(companyId)) return; // another company's news
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => runRefresh(queryClient), DEBOUNCE_MS);
    };
    socket.on("data:changed", onChanged);
    return () => {
      socket.off("connect", join);
      socket.off("data:changed", onChanged);
    };
  }, [socket, companyId, userId, queryClient]);
};

// Asks a Milik admin for an authenticator code before a dangerous action (reset data, delete or
// lock a company, change a licence). One confirmation covers the next 10 minutes.
import { useEffect, useRef, useState } from "react";
import { FaShieldAlt } from "react-icons/fa";
import { adminRequests, getErrorMessage, registerStepUpHandler } from "../../utils/requestMethods";

export default function StepUpPrompt() {
  const [request, setRequest] = useState(null); // { resolve, enrolled }
  const [code, setCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef(null);

  useEffect(
    () =>
      registerStepUpHandler(
        (details) =>
          new Promise((resolve) => {
            setCode("");
            setError("");
            setUseRecovery(false);
            setRequest({ resolve, enrolled: details?.enrolled !== false });
          })
      ),
    []
  );

  useEffect(() => {
    if (request) setTimeout(() => inputRef.current?.focus(), 0);
  }, [request, useRecovery]);

  if (!request) return null;

  const close = (confirmed) => {
    request.resolve(confirmed);
    setRequest(null);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!code.trim()) return;
    setBusy(true);
    setError("");
    try {
      await adminRequests.post("/admin-security/step-up", useRecovery ? { recoveryCode: code.trim() } : { code: code.trim() });
      close(true);
    } catch (err) {
      setError(getErrorMessage(err, "That code did not work."));
      setCode("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/40 px-4" role="dialog" aria-modal="true">
      <form onSubmit={submit} className="w-full max-w-sm border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center gap-2 bg-[#0B3B2E] px-4 py-2.5 text-sm font-bold text-white">
          <FaShieldAlt className="text-[#FF8C00]" /> Confirm it's you
        </div>
        <div className="space-y-3 p-4">
          {request.enrolled ? (
            <p className="text-sm text-slate-700">
              {useRecovery ? "Type one of your recovery codes." : "This action needs your authenticator code."} One confirmation covers the next 10 minutes.
            </p>
          ) : (
            <p className="text-sm text-slate-700">
              Two-factor isn't set up on this account yet. Sign out and sign in again to set it up, then retry this action.
            </p>
          )}
          {error && <p className="border-l-4 border-red-500 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">{error}</p>}
          {request.enrolled && (
            <input
              ref={inputRef}
              value={code}
              onChange={(e) => setCode(useRecovery ? e.target.value : e.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode={useRecovery ? "text" : "numeric"}
              autoComplete="one-time-code"
              placeholder={useRecovery ? "xxxx-xxxx" : "6-digit code"}
              className="h-10 w-full border border-slate-300 px-3 text-center text-lg font-bold tracking-[0.3em] text-slate-900 outline-none focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
              disabled={busy}
            />
          )}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5">
          {request.enrolled ? (
            <button type="button" onClick={() => { setUseRecovery((v) => !v); setCode(""); setError(""); }} className="text-xs font-bold text-[#0B3B2E] hover:text-[#FF8C00]">
              {useRecovery ? "Use authenticator code" : "Use a recovery code"}
            </button>
          ) : <span />}
          <div className="flex gap-2">
            <button type="button" onClick={() => close(false)} className="h-7 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
            {request.enrolled && (
              <button type="submit" disabled={busy || (!useRecovery && code.length !== 6) || !code.trim()} className="h-7 bg-[#FF8C00] px-3 text-xs font-bold text-white hover:bg-[#E67E00] disabled:opacity-50">
                {busy ? "Checking…" : "Confirm"}
              </button>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}

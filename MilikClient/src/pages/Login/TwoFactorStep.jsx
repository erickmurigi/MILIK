// Second sign-in step for Milik admins: set up the authenticator app (first time) or enter its code.
import React, { useEffect, useRef, useState } from 'react';
import { FaShieldAlt, FaCopy, FaDownload } from 'react-icons/fa';
import { adminRequests, getErrorMessage } from '../../utils/requestMethods';
import Spinner from '../../components/common/Spinner';

const inputClass =
  'w-full rounded-lg border border-slate-300 bg-white px-4 py-3 text-center text-2xl font-extrabold tracking-[0.5em] text-[#0B3B2E] outline-none transition placeholder:tracking-normal placeholder:text-base placeholder:font-normal placeholder:text-slate-400 focus:border-[#0B3B2E] focus:ring-4 focus:ring-[#0B3B2E]/10';
const primaryClass =
  'flex w-full items-center justify-center gap-2 rounded-lg bg-[#0B3B2E] px-4 py-3.5 text-[15px] font-extrabold tracking-wide text-white shadow-md transition hover:bg-[#0A3127] disabled:cursor-not-allowed disabled:opacity-60';

function RecoveryCodes({ email, codes, onContinue }) {
  const [saved, setSaved] = useState(false);
  const text = `Milik recovery codes for ${email}\nEach code works once. Keep them somewhere safe.\n\n${codes.join('\n')}\n`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setSaved(true); } catch { /* clipboard blocked */ }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'milik-recovery-codes.txt';
    a.click();
    URL.revokeObjectURL(url);
    setSaved(true);
  };
  return (
    <div>
      <p className="text-sm font-medium text-slate-600">
        If you lose your phone, sign in with one of these codes. Each works once. <b>They won't be shown again.</b>
      </p>
      <div className="mt-4 grid grid-cols-2 gap-2 border border-slate-200 bg-slate-50 p-4 font-mono text-[15px] font-bold text-[#0B3B2E]">
        {codes.map((c) => <span key={c}>{c}</span>)}
      </div>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={copy} className="flex flex-1 items-center justify-center gap-2 border border-slate-300 bg-white py-2 text-sm font-bold text-slate-700 hover:bg-slate-50"><FaCopy /> Copy</button>
        <button type="button" onClick={download} className="flex flex-1 items-center justify-center gap-2 border border-slate-300 bg-white py-2 text-sm font-bold text-slate-700 hover:bg-slate-50"><FaDownload /> Download</button>
      </div>
      <label className="mt-4 flex items-center gap-2 text-sm font-semibold text-slate-700">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="h-4 w-4 accent-[#0B3B2E]" />
        I've saved my recovery codes
      </label>
      <button type="button" disabled={!saved} onClick={onContinue} className={`${primaryClass} mt-5`}>Continue to Milik</button>
    </div>
  );
}

export default function TwoFactorStep({ email, mode, challengeToken, onSignedIn, onCancel }) {
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [trustDevice, setTrustDevice] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [recoveryResult, setRecoveryResult] = useState(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (mode !== 'setup') return undefined;
    let alive = true;
    adminRequests.post('/auth/2fa/setup', { challengeToken })
      .then((res) => { if (alive) setSetup(res.data); })
      .catch((err) => { if (alive) setError(getErrorMessage(err, 'Could not start the setup. Sign in again.')); });
    return () => { alive = false; };
  }, [mode, challengeToken]);

  useEffect(() => { inputRef.current?.focus(); }, [useRecovery, setup]);

  const submit = async (e) => {
    e.preventDefault();
    const value = code.trim();
    if (!value) return;
    setBusy(true);
    setError('');
    try {
      const url = mode === 'setup' ? '/auth/2fa/enable' : '/auth/2fa/verify';
      const body = { challengeToken, trustDevice, ...(useRecovery ? { recoveryCode: value } : { code: value }) };
      const res = await adminRequests.post(url, body);
      if (res.data?.recoveryCodes?.length) setRecoveryResult(res.data);
      else await onSignedIn(res.data);
    } catch (err) {
      setError(getErrorMessage(err, 'That code did not work.'));
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  const title = recoveryResult ? 'Save your recovery codes' : mode === 'setup' ? 'Set up two-factor sign-in' : 'Enter your code';

  return (
    <div>
      <div className="flex items-center gap-2 text-[#FF8C00]">
        <FaShieldAlt />
        <p className="text-xs font-bold uppercase tracking-[0.22em]">Milik admin security</p>
      </div>
      <h2 className="mt-2 text-2xl font-extrabold text-[#0B3B2E]">{title}</h2>

      {error && (
        <div role="alert" className="mt-5 border-l-4 border-red-500 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</div>
      )}

      {recoveryResult ? (
        <div className="mt-5">
          <RecoveryCodes email={email} codes={recoveryResult.recoveryCodes} onContinue={() => onSignedIn(recoveryResult)} />
        </div>
      ) : (
        <form onSubmit={submit} className="mt-5 space-y-4" noValidate>
          {mode === 'setup' ? (
            <>
              <ol className="list-decimal space-y-1 pl-5 text-sm font-medium text-slate-600">
                <li>Install <b>Google Authenticator</b>, <b>Microsoft Authenticator</b> or <b>Authy</b> on your phone.</li>
                <li>In the app, add an account and scan this code.</li>
                <li>Type the 6-digit code the app shows.</li>
              </ol>
              <div className="flex flex-col items-center gap-2 border border-slate-200 bg-slate-50 py-4">
                {setup?.qrDataUrl ? (
                  <img src={setup.qrDataUrl} alt="QR code for your authenticator app" className="h-48 w-48 bg-white p-1" />
                ) : (
                  <div className="flex h-48 w-48 items-center justify-center"><Spinner size="sm" /></div>
                )}
                {setup?.secret && (
                  <p className="px-3 text-center text-xs text-slate-500">
                    Can't scan? Enter this key: <span className="select-all break-all font-mono font-bold text-slate-800">{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</span>
                  </p>
                )}
              </div>
            </>
          ) : (
            <p className="text-sm font-medium text-slate-600">
              {useRecovery ? 'Type one of your saved recovery codes.' : 'Open your authenticator app and type the 6-digit code for Milik.'}
            </p>
          )}

          <input
            ref={inputRef}
            value={code}
            onChange={(e) => setCode(useRecovery ? e.target.value : e.target.value.replace(/\D/g, '').slice(0, 6))}
            inputMode={useRecovery ? 'text' : 'numeric'}
            autoComplete="one-time-code"
            placeholder={useRecovery ? 'xxxx-xxxx' : '6-digit code'}
            className={useRecovery ? inputClass.replace('tracking-[0.5em]', 'tracking-widest') : inputClass}
            disabled={busy || (mode === 'setup' && !setup)}
          />

          <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
            <input type="checkbox" checked={trustDevice} onChange={(e) => setTrustDevice(e.target.checked)} className="h-4 w-4 accent-[#0B3B2E]" />
            Trust this device for 30 days
          </label>

          <button type="submit" disabled={busy || !code.trim() || (!useRecovery && code.length !== 6)} className={primaryClass}>
            {busy ? <><Spinner size="sm" /> Checking…</> : mode === 'setup' ? 'Turn on and sign in' : 'Sign in'}
          </button>

          <div className="flex items-center justify-between text-sm font-bold">
            <button type="button" onClick={onCancel} className="text-slate-500 hover:text-[#0B3B2E]">Back</button>
            {mode === 'verify' && (
              <button type="button" onClick={() => { setUseRecovery((v) => !v); setCode(''); setError(''); }} className="text-[#0B3B2E] hover:text-[#FF8C00]">
                {useRecovery ? 'Use authenticator code' : 'Lost your phone? Use a recovery code'}
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}

import React, { useCallback, useEffect, useState } from "react";
import { FaCopy, FaDownload, FaKey, FaMobileAlt, FaRedoAlt, FaTrash } from "react-icons/fa";
import { toast } from "react-toastify";
import { useSelector } from "react-redux";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import Modal from "../../components/common/Modal";
import { useConfirm } from "../../context/ConfirmContext";
import { adminRequests, getErrorMessage } from "../../utils/requestMethods";
import { getTrustedDeviceToken } from "../../redux/apiCalls";
import { selectCurrentUser } from "../../redux/selectors";
import { fmtDate, fmtDateTime } from "../../utils/dates";

// System Administration → Security: the signed-in Milik admin's two-factor sign-in —
// recovery codes, the browsers trusted for 30 days, and a reset for a new phone.
// Making new codes or resetting asks for an authenticator code first (StepUpPrompt).

const CELL = "px-3 py-1.5 border-r border-gray-100 normal-case";
const LAST_CELL = "px-3 py-1.5 normal-case";
const DANGER_BTN = "p-1 text-red-600 hover:bg-red-50 hover:text-red-800";

const Chip = ({ children }) => (
  <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">{children}</span>
);

function CodesModal({ email, codes, onClose }) {
  const text = `Milik recovery codes for ${email}\nEach code works once. Keep them somewhere safe.\n\n${codes.join("\n")}\n`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); toast.success("Copied"); } catch { toast.error("Copy blocked — use Download"); }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "milik-recovery-codes.txt";
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Modal
      title="New recovery codes"
      icon={<FaKey />}
      onClose={onClose}
      size="sm"
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" onClick={copy} className="inline-flex h-8 items-center gap-1.5 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"><FaCopy size={11} /> Copy</button>
          <button type="button" onClick={download} className="inline-flex h-8 items-center gap-1.5 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"><FaDownload size={11} /> Download</button>
          <button type="button" onClick={onClose} className="h-8 bg-[#0B3B2E] px-4 text-xs font-black text-white hover:bg-[#0A3127]">Done</button>
        </div>
      }
    >
      <p className="text-xs text-slate-600">Your old codes no longer work. Save these now — they won't be shown again.</p>
      <div className="mt-3 grid grid-cols-2 gap-1.5 border border-slate-200 bg-slate-50 p-3 font-mono text-sm font-bold text-[#0B3B2E]">
        {codes.map((c) => <span key={c}>{c}</span>)}
      </div>
    </Modal>
  );
}

export default function SecurityPanel() {
  const confirm = useConfirm();
  const currentUser = useSelector(selectCurrentUser);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [newCodes, setNewCodes] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const token = getTrustedDeviceToken(currentUser?.email);
      const res = await adminRequests.get("/admin-security", token ? { headers: { "x-milik-device": token } } : undefined);
      setData(res.data);
    } catch (err) {
      toast.error(getErrorMessage(err, "Could not load security settings"));
    } finally {
      setLoading(false);
    }
  }, [currentUser?.email]);

  useEffect(() => { load(); }, [load]);

  const regenerate = async () => {
    const ok = await confirm({
      title: "Make new recovery codes?",
      message: "Your current recovery codes will stop working. You'll be asked for your authenticator code.",
      confirmText: "Make New Codes",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await adminRequests.post("/admin-security/recovery-codes");
      setNewCodes(res.data.recoveryCodes);
      load();
    } catch (err) {
      if (err?.response?.data?.code !== "STEP_UP_REQUIRED") toast.error(getErrorMessage(err, "Could not make new codes"));
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    const ok = await confirm({
      title: "Reset your authenticator?",
      message: "Use this when you change phones. Your authenticator, recovery codes and trusted devices are all removed, and you'll set it up again with your new phone the next time you sign in.",
      confirmText: "Reset Authenticator",
      isDangerous: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await adminRequests.post("/admin-security/reset");
      toast.success("Authenticator reset. Sign out and sign in again to set up your new phone.");
      load();
    } catch (err) {
      if (err?.response?.data?.code !== "STEP_UP_REQUIRED") toast.error(getErrorMessage(err, "Could not reset"));
    } finally {
      setBusy(false);
    }
  };

  const removeDevice = useCallback(async (device) => {
    const ok = await confirm({
      title: "Stop trusting this device?",
      message: `${device.label || "This browser"} will need an authenticator code at its next sign-in.`,
      confirmText: "Remove",
      isDangerous: true,
    });
    if (!ok) return;
    try {
      await adminRequests.delete(`/admin-security/devices/${device._id}`);
      setData((d) => ({ ...d, devices: d.devices.filter((x) => x._id !== device._id) }));
    } catch (err) {
      toast.error(getErrorMessage(err, "Could not remove the device"));
    }
  }, [confirm]);

  const devices = data?.devices || [];
  const codesLeft = data?.recoveryCodesLeft ?? 0;

  const renderDeviceRow = useCallback((d) => (
    <>
      <td className={`${CELL} truncate`}>
        <span className="font-semibold text-slate-900">{d.label || "Browser"}</span>
        {d.current && <span className="ml-1.5 border border-emerald-200 bg-emerald-50 px-1 text-[10px] font-bold text-emerald-700">This browser</span>}
      </td>
      <td className={`${CELL} truncate tabular-nums text-slate-700`}>{d.ip || "—"}</td>
      <td className={`${CELL} text-slate-700`}>{fmtDate(d.createdAt)}</td>
      <td className={`${CELL} text-slate-700`}>{fmtDateTime(d.lastUsedAt)}</td>
      <td className={`${LAST_CELL} text-slate-700`}>{fmtDate(d.expiresAt)}</td>
    </>
  ), []);

  const renderDeviceActions = useCallback((d) => (
    <div className="flex justify-end">
      <button type="button" onClick={() => removeDevice(d)} className={DANGER_BTN} title="Stop trusting this device"><FaTrash size={12} /></button>
    </div>
  ), [removeDevice]);

  return (
    <div className="flex h-full flex-col">
      <ListToolbar>
        <Chip>Two-factor: {data ? (data.enabled ? `On since ${fmtDate(data.enabledAt)}` : "Not set up") : "…"}</Chip>
        {data?.enabled && <Chip>Recovery codes left: {codesLeft} / 10</Chip>}
        <Chip>Trusted devices: {devices.length}</Chip>
        <ListToolbar.Divider />
        <ListToolbar.Button variant="outline" icon={FaRedoAlt} onClick={load} disabled={loading}>Refresh</ListToolbar.Button>
        {data?.enabled && (
          <>
            <ListToolbar.Divider />
            <ListToolbar.Button variant="outline" icon={FaKey} onClick={regenerate} disabled={busy}>New Recovery Codes</ListToolbar.Button>
            <ListToolbar.Button variant="danger" icon={FaMobileAlt} onClick={reset} disabled={busy}>Reset Authenticator</ListToolbar.Button>
          </>
        )}
      </ListToolbar>

      {data && !data.enforced && (
        <div className="border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800">
          Two-factor is switched off on the server (MILIK_ADMIN_2FA=off). Admins sign in with a password only.
        </div>
      )}
      {data?.enforced && !data.enabled && (
        <div className="border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800">
          Two-factor isn't set up on this account yet. Sign out and sign in again to set it up.
        </div>
      )}
      {data?.enabled && codesLeft <= 3 && (
        <div className="border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800">
          Only {codesLeft} recovery code{codesLeft === 1 ? "" : "s"} left. Make new ones so you can still get in if you lose your phone.
        </div>
      )}

      <MilikTable
        columns={[
          { label: "Trusted Device", width: "30%" },
          { label: "IP Address", width: "16%" },
          { label: "Trusted Since", width: "16%" },
          { label: "Last Used", width: "20%" },
          { label: "Trusted Until", width: "18%" },
        ]}
        rows={devices}
        loading={loading && devices.length === 0}
        empty="No trusted devices. Tick “Trust this device” when signing in to skip the code on that browser for 30 days."
        tableFixed
        actionsWidth="44px"
        renderRow={renderDeviceRow}
        renderActions={renderDeviceActions}
      />

      {newCodes && <CodesModal email={data?.email} codes={newCodes} onClose={() => setNewCodes(null)} />}
    </div>
  );
}

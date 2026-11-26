import React, { useState } from "react";
import { FaBan, FaEye, FaUnlockAlt, FaSave } from "react-icons/fa";
import Modal from "../../components/common/Modal";
import { toast } from "react-toastify";
import { adminRequests, getErrorMessage as extractErrorMessage } from "../../utils/requestMethods";
import { getEnabledCompanyModuleKeys, MODULE_LABELS } from "../../utils/companyModules";
import {
  ACCESS_SECTIONS,
  buildEmptyPermissionMap,
  normalizePermissionMap,
  setPermissionGroupValue,
  getEffectivePermissionValue,
} from "../../utils/accessMatrix";
import { MODULE_KEY_MAP } from "../../utils/userProfileAssignment";

const sectionCount = (permissions = {}, items = []) =>
  items.reduce((count, item) => count + (permissions?.[item.resource]?.[item.action] ? 1 : 0), 0);

// A self-contained Add/Edit form for a business-scoped Role — same catalogue (ACCESS_SECTIONS) and
// module-access/granular-permission concepts AddUsers.jsx edits per-user, just saved as a reusable,
// named preset instead of being written straight into one user's assignment.
const RoleEditor = ({ role, currentCompany, onClose, onSaved }) => {
  const enabledModuleKeys = getEnabledCompanyModuleKeys(currentCompany);
  const [name, setName] = useState(role?.name || "");
  const [description, setDescription] = useState(role?.description || "");
  const [moduleAccess, setModuleAccess] = useState(() => {
    const base = {};
    enabledModuleKeys.forEach((key) => { base[MODULE_KEY_MAP[key] || key] = "View only"; });
    return { ...base, ...(role?.moduleAccess || {}) };
  });
  const [permissions, setPermissions] = useState(() => normalizePermissionMap(role?.permissions || buildEmptyPermissionMap()));
  const [saving, setSaving] = useState(false);

  const allPerms = ACCESS_SECTIONS.flatMap((s) => s.permissions.filter((p) => !p.moduleKey || enabledModuleKeys.includes(p.moduleKey)));
  const applyPreset = (preset) => {
    if (preset === "full") return setPermissions((p) => setPermissionGroupValue(p, allPerms, true));
    if (preset === "none") return setPermissions((p) => setPermissionGroupValue(p, allPerms, false));
    const viewPerms = allPerms.filter((p) => p.action === "view");
    setPermissions((p) => setPermissionGroupValue(setPermissionGroupValue(p, allPerms, false), viewPerms, true));
  };

  const handleSave = async () => {
    if (!String(name || "").trim()) { toast.error("Role name is required."); return; }
    setSaving(true);
    try {
      const body = { name: name.trim(), description: description.trim(), moduleAccess, permissions };
      if (role?._id) await adminRequests.put(`/roles/${role._id}`, body);
      else await adminRequests.post("/roles", body);
      toast.success(role?._id ? "Role updated." : "Role created.");
      onSaved?.();
    } catch (err) { toast.error(extractErrorMessage(err)); }
    finally { setSaving(false); }
  };

  return (
    <Modal
      onClose={onClose}
      size="lg"
      title={role?._id ? "Edit Role" : "Add Role"}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onClose} className="border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-2 bg-[#0B3B2E] px-4 py-2 text-xs font-black uppercase tracking-wide text-white hover:bg-[#0A3127] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <FaSave /> {saving ? "Saving..." : role?._id ? "Update Role" : "Save Role"}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Role Name *</label>
            <input
              className="w-full border border-slate-300 bg-white px-3 py-2 text-[12px] text-slate-800 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Branch Supervisor"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Description</label>
            <input
              className="w-full border border-slate-300 bg-white px-3 py-2 text-[12px] text-slate-800 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional internal note"
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[10px] font-bold text-slate-500">Quick set:</span>
          {[
            { key: "none", label: "None", cls: "border-red-200 text-red-600 hover:bg-red-50" },
            { key: "readonly", label: "Read Only", cls: "border-blue-200 text-blue-600 hover:bg-blue-50" },
            { key: "full", label: "Full", cls: "border-emerald-200 text-emerald-700 hover:bg-emerald-50" },
          ].map(({ key, label, cls }) => (
            <button key={key} type="button" onClick={() => applyPreset(key)} className={`border px-2 py-0.5 text-[10px] font-extrabold transition-colors ${cls}`}>
              {label}
            </button>
          ))}
        </div>

        <div className="border border-slate-200 bg-slate-50/60 p-3">
          <p className="mb-2 text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-500">Module Access Levels</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {enabledModuleKeys.map((moduleKey) => {
              const mappedKey = MODULE_KEY_MAP[moduleKey] || moduleKey;
              const currentAccess = moduleAccess[mappedKey] || "View only";
              const setAccess = (val) => setModuleAccess((m) => ({ ...m, [mappedKey]: val }));
              return (
                <div key={moduleKey} className="border border-slate-200 bg-white p-2.5">
                  <p className="mb-1.5 text-[11px] font-black text-slate-800">{MODULE_LABELS[moduleKey] || moduleKey}</p>
                  <div className="flex overflow-hidden border border-slate-200 text-[10px] font-bold">
                    {[
                      { val: "Not allowed", icon: <FaBan size={8} />, label: "None", active: "bg-red-500 text-white" },
                      { val: "View only", icon: <FaEye size={8} />, label: "View", active: "bg-blue-500 text-white" },
                      { val: "Full access", icon: <FaUnlockAlt size={8} />, label: "Full", active: "bg-emerald-500 text-white" },
                    ].map(({ val, icon, label, active }) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setAccess(val)}
                        className={`flex flex-1 items-center justify-center gap-1 px-1.5 py-1 transition-colors ${currentAccess === val ? active : "text-slate-400 hover:bg-slate-50"}`}
                      >
                        {icon} {label}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="overflow-hidden border border-slate-200 bg-white">
          <div className="border-b border-slate-100 px-3 py-2">
            <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-500">Granular Action Permissions</p>
          </div>
          <div className="max-h-[40vh] divide-y divide-slate-100 overflow-y-auto">
            {ACCESS_SECTIONS.map((section) => {
              const enabledPermissions = section.permissions.filter((p) => !p.moduleKey || enabledModuleKeys.includes(p.moduleKey));
              if (!enabledPermissions.length) return null;
              const granted = sectionCount(permissions, enabledPermissions);
              return (
                <div key={section.id} className="px-3 py-2">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <p className="text-[11px] font-black text-slate-800">{section.label}</p>
                    <div className="flex items-center gap-1.5">
                      <span className="px-2 py-0.5 text-[9px] font-extrabold bg-slate-100 text-slate-500">{granted}/{enabledPermissions.length}</span>
                      <button type="button" onClick={() => setPermissions((p) => setPermissionGroupValue(p, enabledPermissions, true))} className="border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-extrabold text-emerald-700 hover:bg-emerald-100">All</button>
                      <button type="button" onClick={() => setPermissions((p) => setPermissionGroupValue(p, enabledPermissions, false))} className="border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[9px] font-extrabold text-slate-500 hover:bg-slate-100">None</button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 lg:grid-cols-3">
                    {enabledPermissions.map((p) => {
                      const pMappedKey = p.moduleKey ? (MODULE_KEY_MAP[p.moduleKey] || p.moduleKey) : null;
                      const pTier = pMappedKey ? (moduleAccess[pMappedKey] || "View only") : null;
                      const checked = getEffectivePermissionValue(permissions, pTier, p);
                      return (
                        <label key={`${p.resource}.${p.action}`} className="flex items-center gap-1.5 text-[11px] text-slate-700">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => setPermissions((prev) => setPermissionGroupValue(prev, [p], e.target.checked))}
                            className="h-3 w-3 border-slate-300 text-[#0B3B2E] focus:ring-[#0B3B2E]"
                          />
                          {p.label}
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </Modal>
  );
};

export default RoleEditor;

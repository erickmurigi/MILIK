import React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FaEdit, FaPlus, FaRedoAlt, FaTrashAlt, FaTv } from "react-icons/fa";
import { toast } from "react-toastify";
import { carWashApi, normalizeListPayload } from "../../services/carWashApi";
import CarWashShell from "./CarWashShell";
import useCarWashPermission from "../../hooks/useCarWashPermission";
import AppSelect from "../../components/common/AppSelect";
import Modal from "../../components/common/Modal";
import ListToolbar from "../../components/common/ListToolbar";
import { inputClass, labelClass } from "../../utils/formStyles";
import { useConfirm } from "../../context/ConfirmContext";
import useFormModal from "../../hooks/useFormModal";
import DraftNotice from "../../components/common/DraftNotice";

const METHODS = ["cash", "mpesa", "bank", "card", "other"];
const METHOD_LABELS = { cash: "Cash", mpesa: "M-Pesa", bank: "Bank Transfer", card: "Card / POS", other: "Other" };
const BRANCH_TYPE_LABELS = { vehicle: "Vehicle Wash", carpet: "Carpet / Textile", both: "Both" };
const BRANCH_TYPE_COLORS = {
  vehicle: "border-blue-200 bg-blue-50 text-blue-700",
  carpet:  "border-violet-200 bg-violet-50 text-violet-700",
  both:    "border-emerald-200 bg-emerald-50 text-emerald-700",
};

const emptyDefaultCashbooks = METHODS.reduce((a, m) => { a[m] = ""; return a; }, {});
const emptyForm = {
  name: "", location: "", address: "", phone: "", mpesaShortCode: "",
  branchType: "both", defaultCashbooks: { ...emptyDefaultCashbooks },
  active: true, isDefault: false,
};

const CarWashBranches = () => {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  // the pop-up keeps what was typed across tab switches and refreshes
  const modal = useFormModal("/carwash/branches", "form", emptyForm);
  const { form, setForm, isOpen: showModal } = modal;
  const editingId = modal.record?._id || "";
  const canManage = useCarWashPermission("carwash-branches", "manage");

  const { data: branchesRaw, isLoading: loading, refetch } = useQuery({
    queryKey: ["cw-branches"],
    queryFn: () => carWashApi.listBranches(),
    staleTime: 30_000,
    select: (data) => normalizeListPayload(data, "branches"),
  });
  const rows = branchesRaw ?? [];

  const { data: cashbooksRaw } = useQuery({
    queryKey: ["cw-branch-cashbooks"],
    queryFn: () => carWashApi.listCashbooks(),
    staleTime: 5 * 60_000,
    select: (data) => normalizeListPayload(data, "accounts"),
  });
  const cashbooks = cashbooksRaw ?? [];

  const closeModal = modal.close;

  const openCreate = () => modal.open();

  const openEdit = (row) => {
    modal.open(row, {
      name:          row.name || "",
      location:      row.location || "",
      address:       row.address || "",
      phone:         row.phone || "",
      mpesaShortCode: row.mpesaShortCode || "",
      branchType:    row.branchType || "both",
      defaultCashbooks: METHODS.reduce((a, m) => {
        a[m] = row.defaultCashbooks?.[m]?._id || row.defaultCashbooks?.[m] || "";
        return a;
      }, {}),
      active:    row.active !== false,
      isDefault: row.isDefault === true,
    });
  };

  const setField = (field, value) => setForm((p) => ({ ...p, [field]: value }));
  const setCashbook = (method, value) =>
    setForm((p) => ({ ...p, defaultCashbooks: { ...p.defaultCashbooks, [method]: value } }));

  const submit = async (e) => {
    e.preventDefault();
    try {
      if (editingId) await carWashApi.updateBranch(editingId, form);
      else await carWashApi.createBranch(form);
      closeModal();
      queryClient.invalidateQueries({ queryKey: ["cw-branches"] });
      toast.success("Branch saved");
    } catch (error) {
      toast.error(error?.response?.data?.message || "Unable to save branch");
    }
  };

  const handleDelete = async (row) => {
    if (!(await confirm(`Delete branch "${row.name}"? This cannot be undone.`))) return;
    try {
      await carWashApi.deleteBranch(row._id);
      queryClient.invalidateQueries({ queryKey: ["cw-branches"] });
      toast.success("Branch deleted");
    } catch (error) {
      toast.error(error?.response?.data?.message || "Unable to delete branch");
    }
  };

  // CarWashShell no longer renders its own header strip (showToolbar={false} below), so the
  // "Queue Display" button it used to carry is duplicated here, same handler, inside our own toolbar.
  const openQueueDisplay = () => {
    const activeId = localStorage.getItem("milik_active_company_id");
    if (!activeId) return;
    window.open(`/display/carwash/${activeId}`, "_blank", "noopener,noreferrer");
  };

  return (
    <CarWashShell showToolbar={false}>
      <ListToolbar className="mb-1">
        <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
          Total: {rows.length}
        </span>
        <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
          Active: {rows.filter((r) => r.active !== false).length}
        </span>
        <ListToolbar.Divider />
        <ListToolbar.Button icon={FaRedoAlt} variant="outline" onClick={() => refetch()}>
          Refresh
        </ListToolbar.Button>
        <ListToolbar.Button icon={FaTv} variant="outline" onClick={openQueueDisplay} title="Open customer queue display screen">
          Queue Display
        </ListToolbar.Button>
        {canManage && (
          <ListToolbar.Button icon={FaPlus} variant="accent" className="ml-auto" onClick={openCreate}>
            New Branch
          </ListToolbar.Button>
        )}
      </ListToolbar>
      <div className="min-h-[calc(100vh-14rem)] overflow-x-auto border border-slate-200 bg-white shadow-sm">
        <table className="w-full min-w-[900px] text-xs">
          <thead className="bg-[#0B3B2E] text-white">
            <tr>
              <th className="px-2 py-1.5 text-left font-bold uppercase tracking-wide">Branch</th>
              <th className="px-2 py-1.5 text-left font-bold uppercase tracking-wide">Type</th>
              <th className="px-2 py-1.5 text-left font-bold uppercase tracking-wide">Location</th>
              <th className="px-2 py-1.5 text-left font-bold uppercase tracking-wide">Phone</th>
              <th className="px-2 py-1.5 text-left font-bold uppercase tracking-wide">M-Pesa Short Code</th>
              <th className="px-2 py-1.5 text-left font-bold uppercase tracking-wide">Status</th>
              <th className="px-2 py-1.5 text-right font-bold uppercase tracking-wide">Action</th>
            </tr>
          </thead>
          <tbody>
            {rows.length ? (
              rows.map((row) => (
                <tr key={row._id} className="border-b border-slate-200 hover:bg-slate-50">
                  <td className="px-2 py-1.5">
                    <span className="font-extrabold text-slate-900">{row.name}</span>
                    {row.isDefault && (
                      <span className="ml-2 inline-flex border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 uppercase">Default</span>
                    )}
                  </td>
                  <td className="px-2 py-1.5">
                    <span className={`inline-flex border px-2 py-0.5 text-[10px] font-bold uppercase ${BRANCH_TYPE_COLORS[row.branchType || "both"]}`}>
                      {BRANCH_TYPE_LABELS[row.branchType || "both"]}
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-slate-700">{row.location || "—"}</td>
                  <td className="px-2 py-1.5 text-slate-700">{row.phone || "—"}</td>
                  <td className="px-2 py-1.5 font-mono text-slate-700">{row.mpesaShortCode || "—"}</td>
                  <td className="px-2 py-1.5">
                    <span className={`inline-flex border px-2 py-0.5 text-[11px] font-bold uppercase ${row.active === false ? "border-orange-200 bg-orange-50 text-orange-700" : "border-emerald-200 bg-emerald-50 text-emerald-700"}`}>
                      {row.active === false ? "Inactive" : "Active"}
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <div className="flex items-center justify-end gap-1">
                      {canManage && (
                        <>
                          <button type="button" onClick={() => openEdit(row)} className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900" title="Edit branch">
                            <FaEdit size={12} />
                          </button>
                          {!row.isDefault && (
                            <button type="button" onClick={() => handleDelete(row)} className="p-1 text-red-600 hover:bg-red-50 hover:text-red-800" title="Delete branch">
                              <FaTrashAlt size={12} />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={7} className="px-3 py-10 text-center text-xs font-semibold text-slate-500">
                  {loading ? "Loading…" : "No branches yet. Create your first branch to get started."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {showModal && (
        <Modal
          title={editingId ? "Edit Branch" : "Add Branch"}
          onClose={closeModal}
          footer={
            <>
              <button type="button" onClick={closeModal} className="border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100">Cancel</button>
              {canManage && <button type="submit" form="branch-form" className="bg-[#0B3B2E] px-4 py-2 text-xs font-bold text-white hover:bg-[#0A3127]">Save Branch</button>}
            </>
          }
        >
          <form id="branch-form" onSubmit={submit} className="space-y-4">
            <DraftNotice draft={modal.draft} />

            {/* Basic info */}
            <div className="grid gap-3 md:grid-cols-2">
              <div className="md:col-span-2">
                <label className={labelClass}>Branch Name *</label>
                <input className={inputClass} value={form.name} onChange={(e) => setField("name", e.target.value)} required autoFocus />
              </div>
              <div>
                <label className={labelClass}>Location / Area</label>
                <input className={inputClass} value={form.location} onChange={(e) => setField("location", e.target.value)} placeholder="e.g. Westlands, CBD" />
              </div>
              <div>
                <label className={labelClass}>Phone</label>
                <input className={inputClass} value={form.phone} onChange={(e) => setField("phone", e.target.value)} />
              </div>
              <div className="md:col-span-2">
                <label className={labelClass}>Address</label>
                <input className={inputClass} value={form.address} onChange={(e) => setField("address", e.target.value)} />
              </div>
              <div>
                <label className={labelClass}>M-Pesa Paybill / Till Short Code</label>
                <input className={inputClass} value={form.mpesaShortCode} onChange={(e) => setField("mpesaShortCode", e.target.value)} placeholder="e.g. 522522" />
              </div>
              <div>
                <AppSelect
                  label="Branch Type"
                  value={form.branchType}
                  onChange={(v) => setField("branchType", v ?? "both")}
                  options={[
                    { value: "both", label: "Both (Vehicle + Carpet)" },
                    { value: "vehicle", label: "Vehicle Wash only" },
                    { value: "carpet", label: "Carpet / Textile only" },
                  ]}
                  size="md"
                />
                <p className="mt-1 text-[10px] text-slate-400">Controls which job types staff at this branch can create.</p>
              </div>
              <div className="flex flex-col justify-end gap-3">
                <label className="flex items-center gap-2 text-sm font-bold text-slate-700">
                  <input type="checkbox" checked={form.active} onChange={(e) => setField("active", e.target.checked)} />
                  Active
                </label>
                <label className="flex items-center gap-2 text-sm font-bold text-slate-700">
                  <input type="checkbox" checked={form.isDefault} onChange={(e) => setField("isDefault", e.target.checked)} />
                  Set as default branch
                </label>
              </div>
            </div>

            {/* Default cashbooks */}
            <div className="border border-slate-200">
              <div className="border-b border-slate-200 bg-[#EDF5F1] px-3 py-2">
                <p className="text-[11px] font-extrabold uppercase tracking-wide text-[#0B3B2E]">Default Cashbooks for this Branch</p>
                <p className="mt-0.5 text-[10px] text-slate-500">
                  Override the business-wide defaults. Leave blank to fall back to company settings.
                </p>
              </div>
              <div className="grid gap-3 p-3 sm:grid-cols-2">
                {METHODS.map((method) => (
                  <div key={method}>
                    <AppSelect
                      label={METHOD_LABELS[method]}
                      value={form.defaultCashbooks[method]}
                      onChange={(v) => setCashbook(method, v ?? "")}
                      options={cashbooks.map((cb) => ({ value: cb._id, label: `${cb.code} – ${cb.name}` }))}
                      placeholder="— Use company default —"
                      clearable
                      searchable
                      size="md"
                    />
                  </div>
                ))}
              </div>
            </div>

          </form>
        </Modal>
      )}
    </CarWashShell>
  );
};

export default CarWashBranches;

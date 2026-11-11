import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useTabState } from "../../hooks/useTabState";
import { usePagedList } from "../../hooks/usePagedList";
import { useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import { toast } from "react-toastify";
import {
  FaBan, FaCheckCircle, FaEllipsisV, FaLock, FaPlus,
  FaShieldAlt, FaUnlock, FaUserEdit,
} from "react-icons/fa";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import PaginationBar from "../../components/PaginationBar";
import { adminRequests } from "../../utils/requestMethods";
import { useChangeEffect } from "../../hooks/useChangeEffect";

const STATUS_FILTERS = ["All", "Active", "Locked", "Inactive"];

const userStatusInfo = (user) => {
  if (user?.locked)           return { label: "Locked",   cls: "border-amber-200 bg-amber-50 text-amber-700"   };
  if (user?.isActive === false) return { label: "Inactive", cls: "border-red-200 bg-red-50 text-red-700"         };
  return                              { label: "Active",   cls: "border-emerald-200 bg-emerald-50 text-emerald-700" };
};

const moduleAccessSummary = (user) => {
  const seen = new Set();
  (Array.isArray(user?.companyAssignments) ? user.companyAssignments : []).forEach((a) => {
    Object.entries(a?.moduleAccess || {}).forEach(([key, val]) => {
      if (val === "View only" || val === "Full access") seen.add(key);
    });
  });
  return [...seen];
};

const MODULE_SHORT = {
  propertyMgmt: "Prop Mgmt", accounts: "Accounts", humanResource: "HR",
  propertySale: "Sale", carwash: "Car Wash", inventory: "Inventory", procurement: "Procurement",
};

export default function CompanyUsers() {
  const navigate      = useNavigate();
  const currentCompany = useSelector((s) => s.company?.currentCompany);
  const currentUser   = useSelector((s) => s.auth?.currentUser);

  const [search,       setSearch]       = useTabState("/users:search",       "");
  const [statusFilter, setStatusFilter] = useTabState("/users:statusFilter", "All");
  const [page,         setPage]         = useTabState("/users:page",         1);
  const [pageSize,     setPageSize]     = useTabState("/users:pageSize",     50);
  const [actionMenuId, setActionMenuId] = useState(null);
  const [togglingId,   setTogglingId]   = useState(null);

  const companyId = useMemo(() =>
    currentCompany?._id || (typeof currentUser?.company === "string" ? currentUser.company : currentUser?.company?._id),
    [currentCompany, currentUser]
  );

  const canManageUsers = Boolean(
    currentUser?.adminAccess || currentUser?.isSystemAdmin || currentUser?.superAdminAccess
  );

  // The page's own user list — the shared users slice is also loaded (for a different company scope)
  // by System Setup, so the last reply to land used to decide what this list showed.
  const userParams = useMemo(
    () => ({ company: companyId, status: statusFilter === "All" ? "all" : statusFilter.toLowerCase() }),
    [companyId, statusFilter]
  );
  const fetchUsers = useCallback(({ company, status }, { signal } = {}) => adminRequests.get("/users", { params: { status, companyId: company }, signal }).then((res) => {
    const data = Array.isArray(res.data?.users) ? res.data.users : Array.isArray(res.data) ? res.data : [];
    return { data, total: data.length, pages: 1 };
  }), []);
  const onUsersError = useCallback(() => toast.error("Failed to load users"), []);
  const { rows: users, loading: isFetching, blank: usersBlank, reload: load } = usePagedList("/users", userParams, fetchUsers, { onError: onUsersError });
  useChangeEffect(() => { setPage(1); }, [search, statusFilter, setPage]);

  useEffect(() => {
    const close = () => setActionMenuId(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, []);

  const filtered = useMemo(() => {
    if (!search.trim()) return users;
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      const name = `${u.surname || ""} ${u.otherNames || ""}`.toLowerCase();
      return name.includes(q) || (u.email || "").toLowerCase().includes(q) || (u.phoneNumber || "").toLowerCase().includes(q);
    });
  }, [users, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paginated  = filtered.slice((page - 1) * pageSize, page * pageSize);

  const active   = users.filter((u) => !u.locked && u.isActive !== false).length;
  const locked   = users.filter((u) =>  u.locked).length;
  const inactive = users.filter((u) => !u.locked && u.isActive === false).length;

  const handleToggleLock = async (user) => {
    const action = user.locked ? "unlock" : "lock";
    setTogglingId(user._id);
    setActionMenuId(null);
    try {
      await adminRequests.put(`/users/${user._id}`, { locked: !user.locked });
      toast.success(`User ${action}ed`);
      load();
    } catch {
      toast.error(`Failed to ${action} user`);
    } finally { setTogglingId(null); }
  };

  const handleToggleActive = async (user) => {
    const activate = user.isActive === false;
    setTogglingId(user._id);
    setActionMenuId(null);
    try {
      await adminRequests.put(`/users/${user._id}`, { isActive: activate });
      toast.success(activate ? "User activated" : "User deactivated");
      load();
    } catch {
      toast.error("Failed to update user status");
    } finally { setTogglingId(null); }
  };

  return (
    <DashboardLayout lockContentScroll>
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-gradient-to-br from-slate-50 via-white to-slate-100 p-2">
        <div className="mx-auto flex h-full w-full max-w-none min-h-0 flex-1 flex-col gap-2">

          {/* Toolbar */}
          <ListToolbar>
            <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">{active} active</span>
            <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">{locked} locked</span>
            <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">{inactive} inactive</span>
            <ListToolbar.Divider />
            <ListToolbar.Input
              width="w-56"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, email, phone…"
            />
            {STATUS_FILTERS.map((f) => (
              <ListToolbar.Button
                key={f}
                variant={statusFilter === f ? "primary" : "outline"}
                onClick={() => setStatusFilter(f)}
              >
                {f}
              </ListToolbar.Button>
            ))}
            <ListToolbar.Divider />
            <span className="shrink-0 text-[10px] font-semibold text-slate-400">{filtered.length} user{filtered.length !== 1 ? "s" : ""}</span>
            <ListToolbar.Button icon={FaPlus} onClick={() => navigate("/users/new", { state: { returnTo: "/users" } })} className="ml-auto">
              Add User
            </ListToolbar.Button>
          </ListToolbar>

          {/* Table */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white shadow-lg">
          <MilikTable
            columns={[
              { label: "Name" },
              { label: "Email", className: "hidden sm:table-cell" },
              { label: "Phone", className: "hidden md:table-cell" },
              { label: "Profile", className: "hidden lg:table-cell" },
              { label: "Modules", className: "hidden lg:table-cell" },
              { label: "Status" },
            ]}
            rows={paginated}
            rowKey="_id"
            loading={usersBlank}
            empty={search ? "No users match your search." : "No users found."}
            rowClassName={(user) => (togglingId === user._id ? "opacity-60" : "")}
            renderActions={(user) => {
              const busy = togglingId === user._id;
              const isMe = user._id === currentUser?._id;
              return (
                <div className="flex items-center justify-end gap-1">
                  <button
                    onClick={() => navigate(`/users/${user._id}/edit`, { state: { returnTo: "/users" } })}
                    title="Edit user"
                    className="px-2 py-1 border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  >
                    <FaUserEdit size={11} />
                  </button>
                  <div className="relative" onClick={(e) => e.stopPropagation()}>
                    <button
                      onClick={() => setActionMenuId(actionMenuId === user._id ? null : user._id)}
                      title="More actions"
                      className="px-2 py-1 border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                    >
                      <FaEllipsisV size={11} />
                    </button>
                    {actionMenuId === user._id && (
                      <div className="absolute right-0 top-full z-50 mt-1 w-44 border border-slate-200 bg-white shadow-lg">
                        {canManageUsers && (
                          <button
                            onClick={() => handleToggleLock(user)}
                            disabled={busy}
                            className="flex w-full items-center gap-2 px-3 py-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            {user.locked ? <FaUnlock className="text-amber-500" /> : <FaLock className="text-amber-500" />}
                            {user.locked ? "Unlock user" : "Lock user"}
                          </button>
                        )}
                        {canManageUsers && !isMe && (
                          <button
                            onClick={() => handleToggleActive(user)}
                            disabled={busy}
                            className="flex w-full items-center gap-2 px-3 py-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            {user.isActive === false
                              ? <><FaCheckCircle className="text-emerald-500" /> Activate user</>
                              : <><FaBan className="text-red-500" /> Deactivate user</>}
                          </button>
                        )}
                        <div className="mx-2 border-t border-gray-100" />
                        <button
                          onClick={() => { navigate(`/users/${user._id}/edit`, { state: { returnTo: "/users" } }); setActionMenuId(null); }}
                          className="flex w-full items-center gap-2 px-3 py-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <FaShieldAlt className="text-[#0B3B2E]" /> Edit permissions
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            }}
            renderRow={(user) => {
              const status  = userStatusInfo(user);
              const modules = moduleAccessSummary(user);
              const fullName = `${user.surname || ""} ${user.otherNames || ""}`.trim();
              const initials = `${(user.surname || "")[0] || ""}${(user.otherNames || "")[0] || ""}`.toUpperCase();
              const isMe = user._id === currentUser?._id;

              return (
                <>
                  <td className="px-3 py-1.5 border-r border-gray-100">
                    <div className="flex items-center gap-2">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center bg-[#0B3B2E] text-[9px] font-black text-white">
                        {initials || "?"}
                      </span>
                      <div>
                        <div className="font-bold text-slate-900">
                          {fullName || "—"}
                          {isMe && <span className="ml-1.5 rounded-full bg-blue-100 px-1.5 py-0.5 text-[9px] font-extrabold text-blue-700">You</span>}
                        </div>
                        <div className="text-[10px] text-slate-400 sm:hidden">{user.email || "—"}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-1.5 border-r border-gray-100 hidden sm:table-cell text-slate-700">{user.email || "—"}</td>
                  <td className="px-3 py-1.5 border-r border-gray-100 hidden md:table-cell text-slate-700">{user.phoneNumber || "—"}</td>
                  <td className="px-3 py-1.5 border-r border-gray-100 hidden lg:table-cell">
                    <span className="inline-flex rounded-full border border-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                      {user.profile || "—"}
                    </span>
                  </td>
                  <td className="px-3 py-1.5 border-r border-gray-100 hidden lg:table-cell">
                    <div className="flex flex-wrap gap-1">
                      {modules.length === 0 ? (
                        <span className="text-[10px] text-slate-400">None</span>
                      ) : (
                        modules.slice(0, 3).map((m) => (
                          <span key={m} className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[9px] font-bold text-slate-600">
                            {MODULE_SHORT[m] || m}
                          </span>
                        ))
                      )}
                      {modules.length > 3 && (
                        <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[9px] font-bold text-slate-500">+{modules.length - 3}</span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-1.5 border-r border-gray-100">
                    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-black ${status.cls}`}>
                      {status.label === "Active"   && <FaCheckCircle className="text-[9px]" />}
                      {status.label === "Locked"   && <FaLock className="text-[9px]" />}
                      {status.label === "Inactive" && <FaBan className="text-[9px]" />}
                      {status.label}
                    </span>
                  </td>
                </>
              );
            }}
          />
          <PaginationBar
            page={page}
            pages={totalPages}
            total={filtered.length}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(n) => { setPageSize(n); setPage(1); }}
            loading={isFetching}
            label="users"
          />
          </div>

        </div>
      </div>
    </DashboardLayout>
  );
}

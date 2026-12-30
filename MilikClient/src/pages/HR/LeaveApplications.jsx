import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTabState } from "../../hooks/useTabState";
import {
  FaPlus, FaRedoAlt, FaFilter, FaSearch, FaCheck, FaTimes, FaBan,
  FaCalendarAlt, FaUser, FaTag, FaEye,
} from 'react-icons/fa';
import DashboardLayout from '../../components/Layout/DashboardLayout';
import AppSelect from '../../components/common/AppSelect';
import ListToolbar from '../../components/common/ListToolbar';
import MilikConfirmDialog from '../../components/Modals/MilikConfirmDialog';
import { adminRequests } from '../../utils/requestMethods';
import { toast } from 'react-toastify';
import { fmtDate } from '../../utils/dates';

const STATUS_BADGE = {
  Pending:   'border-amber-200 bg-amber-50 text-amber-700',
  Approved:  'border-emerald-200 bg-emerald-50 text-emerald-700',
  Rejected:  'border-rose-200 bg-rose-50 text-rose-700',
  Cancelled: 'border-slate-200 bg-slate-50 text-slate-500',
  Draft:     'border-indigo-200 bg-indigo-50 text-indigo-600',
};

const STATUS_TABS = [
  { value: '',          label: 'All' },
  { value: 'Pending',   label: 'Pending' },
  { value: 'Approved',  label: 'Approved' },
  { value: 'Rejected',  label: 'Rejected' },
  { value: 'Cancelled', label: 'Cancelled' },
];

import PaginationBar from '../../components/PaginationBar';
import MilikTable from '../../components/common/MilikTable';
import { useChangeEffect } from "../../hooks/useChangeEffect";
import useDebounce from "../../hooks/useDebounce";
import useApprovalGuard from "../../hooks/useApprovalGuard";

// ── Apply Leave Modal ─────────────────────────────────────────────────────────
function ApplyLeaveModal({ employees = [], leaveTypes = [], onClose, onSaved }) {
  const [form, setForm] = useState({ employee: '', leaveType: '', startDate: '', endDate: '', reason: '' });
  const [saving, setSaving] = useState(false);

  const set = (k) => (e) => setForm((p) => ({ ...p, [k]: e.target.value }));

  const handleSubmit = async (ev) => {
    ev.preventDefault();
    if (!form.employee)   { toast.error('Select an employee'); return; }
    if (!form.leaveType)  { toast.error('Select a leave type'); return; }
    if (!form.startDate)  { toast.error('Start date is required'); return; }
    if (!form.endDate)    { toast.error('End date is required'); return; }
    if (form.endDate < form.startDate) { toast.error('End date must be on or after start date'); return; }

    setSaving(true);
    try {
      await adminRequests.post('/hr/leave-applications', form);
      toast.success('Leave application submitted');
      onSaved();
    } catch (e) {
      toast.error(e?.response?.data?.message || 'Failed to submit application');
    } finally {
      setSaving(false);
    }
  };

  const inputCls = 'w-full rounded border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20';

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-lg border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
          <div>
            <div className="text-[10px] font-black uppercase tracking-widest text-emerald-700">Leave Management</div>
            <h2 className="text-sm font-black text-slate-900">Apply for Leave</h2>
          </div>
          <button onClick={onClose} className="p-1.5 text-slate-400 hover:bg-slate-100"><FaTimes size={12} /></button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 p-5">
          <div>
            <label className="mb-0.5 block text-xs font-semibold text-slate-700">Employee <span className="text-red-500">*</span></label>
            <AppSelect
              value={form.employee}
              onChange={(v) => setForm((p) => ({ ...p, employee: v ?? '' }))}
              options={employees.map((e) => ({ value: e._id, label: `${e.surname} ${e.otherNames} (${e.employeeNumber})` }))}
              placeholder="Select employee…"
              searchable
              size="sm"
            />
          </div>

          <div>
            <label className="mb-0.5 block text-xs font-semibold text-slate-700">Leave Type <span className="text-red-500">*</span></label>
            <AppSelect
              value={form.leaveType}
              onChange={(v) => setForm((p) => ({ ...p, leaveType: v ?? '' }))}
              options={leaveTypes.map((l) => ({ value: l._id, label: `${l.name} (${l.daysPerYear} days/yr)` }))}
              placeholder="Select leave type…"
              searchable
              size="sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-0.5 block text-xs font-semibold text-slate-700">Start Date *</label>
              <input type="date" value={form.startDate} onChange={set('startDate')} className={inputCls} />
            </div>
            <div>
              <label className="mb-0.5 block text-xs font-semibold text-slate-700">End Date *</label>
              <input type="date" value={form.endDate} onChange={set('endDate')} className={inputCls} />
            </div>
          </div>

          <div>
            <label className="mb-0.5 block text-xs font-semibold text-slate-700">Reason</label>
            <textarea value={form.reason} onChange={set('reason')} rows={2}
              className="w-full rounded border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20 resize-none"
              placeholder="Optional reason for leave..."
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={onClose} className="rounded-md border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="rounded-md bg-[#0B3B2E] px-4 py-2 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
              {saving ? 'Submitting…' : 'Submit Application'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────
export default function LeaveApplications() {
  const queryClient = useQueryClient();
  const approvalBlock = useApprovalGuard(); // nobody approves their own leave (matched by email)
  const [page, setPage]         = useTabState('/hr/leave:page', 1);
  const [pageSize, setPageSize] = useTabState('/hr/leave:pageSize', 50);
  const [statusFilter, setStatusFilter] = useTabState('/hr/leave:statusFilter', '');
  const [typeFilter, setTypeFilter]     = useTabState('/hr/leave:typeFilter', '');
  const [search, setSearch]             = useTabState('/hr/leave:search', '');
  const [range, setRange]               = useTabState('/hr/leave:range', { from: '', to: '' });
  const debouncedSearch = useDebounce(search, 350);
  const filtersSet = Boolean(statusFilter || typeFilter || search || range.from || range.to);
  const resetFilters = () => { setStatusFilter(''); setTypeFilter(''); setSearch(''); setRange({ from: '', to: '' }); };
  const [showApply, setShowApply] = useState(false);
  const [confirm, setConfirm]   = useState({ isOpen: false });

  const { data: appData, isLoading: loading, isPlaceholderData, error, refetch } = useQuery({
    queryKey: ['hr-leave-applications', page, pageSize, statusFilter, typeFilter, debouncedSearch, range.from, range.to],
    queryFn: async () => {
      const params = { page, limit: pageSize };
      if (statusFilter) params.status = statusFilter;
      if (typeFilter)   params.leaveType = typeFilter;
      if (debouncedSearch.trim()) params.search = debouncedSearch.trim();
      if (range.from) params.from = range.from; // leave overlapping these days
      if (range.to)   params.to = range.to;
      const res = await adminRequests.get('/hr/leave-applications', { params });
      return res.data;
    },
    placeholderData: (prev) => prev,
  });

  const { data: leaveTypes = [] } = useQuery({
    queryKey: ['hr-leave-types-ref'],
    queryFn: () => adminRequests.get('/hr/leave-types').then((r) => r.data || []),
    staleTime: 5 * 60_000,
  });

  const { data: employeesData } = useQuery({
    queryKey: ['hr-employees-ref'],
    queryFn: () => adminRequests.get('/hr/employees', { params: { limit: 200 } }).then((r) => r.data?.employees || []),
    staleTime: 5 * 60_000,
  });
  const employeesList = employeesData ?? [];

  useEffect(() => { if (error) toast.error('Failed to load leave applications'); }, [error]);
  useChangeEffect(() => { setPage(1); }, [statusFilter, typeFilter, debouncedSearch, range.from, range.to]);

  const applications = appData?.applications ?? [];
  const total = appData?.total ?? 0;
  const totalPages = appData?.totalPages ?? 1;

  const handleApprove = (app) => {
    setConfirm({
      isOpen: true,
      title: 'Approve Leave',
      message: `Approve ${app.employee?.surname} ${app.employee?.otherNames}'s ${app.leaveType?.name} (${app.days} day${app.days !== 1 ? 's' : ''})?`,
      isDangerous: false,
      confirmText: 'Approve',
      onConfirm: async () => {
        try {
          await adminRequests.patch(`/hr/leave-applications/${app._id}/approve`);
          toast.success('Leave approved');
          queryClient.invalidateQueries({ queryKey: ['hr-leave-applications'] });
        } catch (e) { toast.error(e?.response?.data?.message || 'Failed'); }
        finally     { setConfirm((p) => ({ ...p, isOpen: false })); }
      },
    });
  };

  const handleReject = (app) => {
    setConfirm({
      isOpen: true,
      title: 'Reject Leave',
      message: `Reject ${app.employee?.surname} ${app.employee?.otherNames}'s leave application?`,
      isDangerous: true,
      confirmText: 'Reject',
      onConfirm: async () => {
        try {
          await adminRequests.patch(`/hr/leave-applications/${app._id}/reject`);
          toast.success('Leave rejected');
          queryClient.invalidateQueries({ queryKey: ['hr-leave-applications'] });
        } catch (e) { toast.error(e?.response?.data?.message || 'Failed'); }
        finally     { setConfirm((p) => ({ ...p, isOpen: false })); }
      },
    });
  };

  const handleCancel = (app) => {
    setConfirm({
      isOpen: true,
      title: 'Cancel Application',
      message: `Cancel this leave application for ${app.employee?.surname} ${app.employee?.otherNames}?`,
      isDangerous: true,
      confirmText: 'Cancel Leave',
      onConfirm: async () => {
        try {
          await adminRequests.patch(`/hr/leave-applications/${app._id}/cancel`);
          toast.success('Application cancelled');
          queryClient.invalidateQueries({ queryKey: ['hr-leave-applications'] });
        } catch (e) { toast.error(e?.response?.data?.message || 'Failed'); }
        finally     { setConfirm((p) => ({ ...p, isOpen: false })); }
      },
    });
  };

  return (
    <DashboardLayout lockContentScroll>
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-slate-50">

        {/* Header */}
        <div className="flex-shrink-0 border-b border-slate-200 bg-white px-3 py-2">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-700">Human Resource · Leave</div>
              <h1 className="text-sm font-black text-slate-900 leading-tight">Leave Applications</h1>
            </div>
            <div className="flex items-center gap-2">
              <button onClick={refetch} className="inline-flex h-7 items-center gap-1.5 rounded border border-slate-200 bg-white px-3 text-xs font-bold text-slate-600 hover:bg-slate-50">
                <FaRedoAlt size={10} /> Refresh
              </button>
              <button onClick={() => setShowApply(true)} className="inline-flex h-7 items-center gap-1.5 rounded bg-[#F85A00] px-3 text-xs font-black text-white hover:bg-[#D94E00]">
                <FaPlus size={10} /> Apply Leave
              </button>
            </div>
          </div>
        </div>

        {/* Filters */}
        <ListToolbar>
          {STATUS_TABS.map((tab) => (
            <ListToolbar.Button
              key={tab.value}
              type="button"
              variant={statusFilter === tab.value ? 'primary' : 'outline'}
              onClick={() => setStatusFilter(tab.value)}
            >
              {tab.label}
            </ListToolbar.Button>
          ))}

          <ListToolbar.Divider />

          <AppSelect
            value={typeFilter}
            onChange={(v) => setTypeFilter(v ?? '')}
            options={leaveTypes.map((l) => ({ value: l._id, label: l.name }))}
            placeholder="All leave types"
            clearable
            compact
          />
          <ListToolbar.Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Employee name, number…" width="w-40" />
          <ListToolbar.DateRange from={range.from} to={range.to} onChange={setRange} />
          {filtersSet && <ListToolbar.Button icon={FaTimes} variant="outline" onClick={resetFilters}>Reset</ListToolbar.Button>}

          <span className="ml-auto shrink-0 whitespace-nowrap pl-2 text-[9px] font-semibold text-slate-400">{total} result{total !== 1 ? 's' : ''}</span>
        </ListToolbar>

        {/* Table */}
        <MilikTable
          columns={[
            { label: 'Employee' },
            { label: 'Leave Type' },
            { label: 'Period' },
            { label: 'Days', align: 'center' },
            { label: 'Status' },
          ]}
          rows={applications}
          loading={loading}
          refreshing={isPlaceholderData}
          empty="No applications match the current filters."
          renderRow={(app) => (
            <>
              <td className="px-3 py-1 border-r border-gray-100">
                <div className="font-black text-slate-900">{app.employee?.surname} {app.employee?.otherNames}</div>
                <div className="text-[10px] text-slate-400">{app.employee?.employeeNumber}</div>
              </td>
              <td className="px-3 py-1 border-r border-gray-100">
                <div className="flex items-center gap-1.5 font-semibold text-slate-700">
                  <FaTag size={9} className="text-slate-400" />{app.leaveType?.name}
                </div>
                {app.leaveType?.isPaid === false && (
                  <span className="text-[10px] text-rose-500 font-semibold">Unpaid</span>
                )}
              </td>
              <td className="px-3 py-1 border-r border-gray-100 text-slate-600">
                <div className="flex items-center gap-1"><FaCalendarAlt size={9} className="text-slate-400" />{fmtDate(app.startDate)}</div>
                <div className="text-[10px] text-slate-400">to {fmtDate(app.endDate)}</div>
              </td>
              <td className="px-3 py-1 border-r border-gray-100 text-center">
                <span className="inline-flex rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-black text-slate-700">{app.days}</span>
              </td>
              <td className="px-3 py-1 border-r border-gray-100">
                <span className={`rounded-full border px-2 py-0.5 text-[10px] font-black ${STATUS_BADGE[app.status] || 'border-slate-200 bg-slate-50 text-slate-500'}`}>
                  {app.status}
                </span>
              </td>
            </>
          )}
          renderActions={(app) => (
            <div className="flex flex-wrap justify-end gap-1">
              {app.status === 'Pending' && (
                <>
                  <button
                    onClick={() => handleApprove(app)}
                    disabled={!!approvalBlock(app.employee?.email)}
                    title={approvalBlock(app.employee?.email) ? 'This is your own leave application, so a different person must approve it.' : undefined}
                    className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-[10px] font-black text-emerald-700 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <FaCheck size={8} /> Approve
                  </button>
                  <button onClick={() => handleReject(app)} className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2 py-1 text-[10px] font-black text-rose-700 hover:bg-rose-100">
                    <FaTimes size={8} /> Reject
                  </button>
                </>
              )}
              {['Pending', 'Approved'].includes(app.status) && (
                <button onClick={() => handleCancel(app)} className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] font-black text-slate-600 hover:bg-slate-100">
                  <FaBan size={8} /> Cancel
                </button>
              )}
            </div>
          )}
        />

        <PaginationBar
          page={page}
          pages={totalPages}
          total={total}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(n) => { setPageSize(n); setPage(1); }}
          loading={loading}
          label="applications"
        />
      </div>

      {showApply && <ApplyLeaveModal employees={employeesList} leaveTypes={leaveTypes} onClose={() => setShowApply(false)} onSaved={() => { setShowApply(false); queryClient.invalidateQueries({ queryKey: ['hr-leave-applications'] }); }} />}
      <MilikConfirmDialog {...confirm} onClose={() => setConfirm((p) => ({ ...p, isOpen: false }))} />
    </DashboardLayout>
  );
}

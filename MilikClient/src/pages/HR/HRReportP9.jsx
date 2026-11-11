import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { useTabState } from '../../hooks/useTabState';
import { useSelector } from 'react-redux';
import { FaFileAlt, FaRedoAlt, FaPrint, FaSearch } from 'react-icons/fa';
import AppSelect from "../../components/common/AppSelect";
import DashboardLayout from '../../components/Layout/DashboardLayout';
import PrintLetterhead from '../../components/HR/PrintLetterhead';
import { selectCurrentCompany } from '../../redux/selectors';
import { adminRequests } from '../../utils/requestMethods';
import { toast } from 'react-toastify';
import { useStaleRows, STALE_BODY_CLASS } from '../../hooks/useStaleRows';
import TableProgressBar from '../../components/common/TableProgressBar';
import { printTabularList } from '../../utils/printKit';

const fmtKES = (n) =>
  `KES ${Number(n || 0).toLocaleString('en-KE', { minimumFractionDigits: 2 })}`;

const currentYear = new Date().getFullYear();
const YEARS = Array.from({ length: 6 }, (_, i) => currentYear - 5 + i);

const STATUS_STYLE = {
  Draft:      'text-slate-400',
  Processing: 'text-amber-500',
  Approved:   'text-blue-600',
  Paid:       'text-emerald-600',
  Closed:     'text-rose-500',
};

export default function HRReportP9() {
  const [employees, setEmployees] = useState([]);
  const [employeeId, setEmployeeId] = useTabState('/hr/reports/p9:employeeId', '');
  const [year, setYear]   = useTabState('/hr/reports/p9:year', currentYear);
  const [data, setData]   = useState(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useTabState('/hr/reports/p9:search', '');

  useEffect(() => {
    adminRequests.get('/hr/reports/employees-list')
      .then((r) => setEmployees(r.data || []))
      .catch(() => {});
  }, []);

  const loadReqRef = useRef(0);
  const load = useCallback(async () => {
    if (!employeeId) return;
    const requestId = ++loadReqRef.current;
    setLoading(true);
    try {
      const res = await adminRequests.get('/hr/reports/p9', { params: { employeeId, year } });
      if (requestId !== loadReqRef.current) return; // superseded by a newer request
      setData(res.data);
    } catch (e) {
      toast.error(e?.response?.data?.message || 'Failed to load P9 data');
      setData(null);
    } finally {
      if (requestId === loadReqRef.current) setLoading(false);
    }
  }, [employeeId, year]);

  useEffect(() => { load(); }, [load]);
  // loading without blanking: the last report stays faded while the next one loads
  const { stale, showSpinner, spinnerVisible } = useStaleRows(data?.months, loading);

  const company = useSelector(selectCurrentCompany) || {};

  const emp = data?.employee;
  const months = data?.months || [];
  const totals = data?.totals || {};

  const handlePrint = () => {
    if (!data || !months.length) return;
    const fullName = `${emp?.surname || ''} ${emp?.otherNames || ''}`.trim();
    const printed = printTabularList({
      title: `P9 Tax Deduction Card — ${data.year}`,
      subtitle: `${fullName} · Kenya Revenue Authority`,
      company,
      kicker: 'Human Resource',
      summaryItems: [
        ['Employee Name', fullName], ['Employee No.', emp?.employeeNumber || '—'], ['KRA PIN', emp?.kraPin || '—'],
        ['Department', emp?.department?.name || '—'], ['Designation', emp?.designation?.name || '—'],
        ['Annual Gross Income', fmtKES(totals.grossSalary)], ['Total PAYE Deducted', fmtKES(totals.paye)], ['Total Net Pay', fmtKES(totals.netSalary)],
      ],
      columns: [
        { label: 'Month', key: 'label', bold: true },
        { label: 'Gross', align: 'right', value: (m) => fmtKES(m.grossSalary) },
        { label: 'Personal Relief', align: 'right', value: (m) => `(${fmtKES(m.personalRelief)})`, tone: () => 'pos' },
        { label: 'PAYE', align: 'right', bold: true, value: (m) => fmtKES(m.paye), tone: () => 'neg' },
        { label: 'SHA', align: 'right', value: (m) => fmtKES(m.nhif), tone: () => 'neg' },
        { label: 'NSSF', align: 'right', value: (m) => fmtKES(m.nssf), tone: () => 'neg' },
        { label: 'AHL', align: 'right', value: (m) => fmtKES(m.ahl), tone: () => 'neg' },
        { label: 'Net Pay', align: 'right', bold: true, value: (m) => fmtKES(m.netSalary), tone: () => 'pos' },
        { label: 'Status', key: 'status' },
      ],
      rows: months,
      totalsRow: ['Annual Total', fmtKES(totals.grossSalary), `(${fmtKES(totals.personalRelief)})`, fmtKES(totals.paye), fmtKES(totals.nhif), fmtKES(totals.nssf), fmtKES(totals.ahl), fmtKES(totals.netSalary), ''],
      notes: ['Computer-generated P9 certificate — does not require a signature.'],
    });
    if (!printed) toast.error('Pop-up blocked — allow pop-ups for this site to print');
  };

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    if (!q) return employees;
    return employees.filter((e) =>
      `${e.surname} ${e.otherNames}`.toLowerCase().includes(q)
      || (e.employeeNumber || '').toLowerCase().includes(q)
    );
  }, [employees, search]);


  return (
    <DashboardLayout lockContentScroll>
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-slate-50">

        {/* Header */}
        <div className="flex-shrink-0 border-b border-slate-200 bg-white px-4 py-2.5 shadow-sm print-hide">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-700">Human Resource · Reports</div>
              <h1 className="text-sm font-black text-slate-900 leading-tight">P9 Form — Annual Tax Certificate</h1>
            </div>
            <div className="flex items-center gap-2">
              {data && months.length > 0 && (
                <button onClick={handlePrint} className="flex h-7 items-center gap-1.5 rounded bg-[#0B3B2E] px-3 text-xs font-black text-white hover:bg-[#0A3127]">
                  <FaPrint size={10} /> Print P9
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="min-h-0 flex-1 flex overflow-hidden">

          {/* Sidebar: Employee picker */}
          <div className="print-hide flex w-56 shrink-0 flex-col border-r border-slate-200 bg-white">
            <div className="flex-shrink-0 border-b border-slate-100 p-3 space-y-2">
              <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">Select Employee</div>
              <div className="relative">
                <FaSearch className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[9px] text-slate-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search…"
                  className="h-7 w-full rounded border border-slate-200 bg-slate-50 pl-7 pr-3 text-[11px] text-slate-800 focus:outline-none focus:ring-1 focus:ring-[#0B3B2E]"
                />
              </div>
              <AppSelect
                value={year}
                onChange={(v) => setYear(v ?? currentYear)}
                options={YEARS.map((y) => ({ value: y, label: String(y) }))}
                size="sm"
              />
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-slate-50">
              {filtered.map((e) => (
                <button
                  key={e._id}
                  onClick={() => setEmployeeId(e._id)}
                  className={`w-full px-3 py-2.5 text-left hover:bg-slate-50 transition-colors ${employeeId === e._id ? 'bg-emerald-50 border-l-2 border-emerald-600' : ''}`}
                >
                  <div className="text-xs font-black text-slate-900 truncate">{e.surname} {e.otherNames}</div>
                  <div className="text-[10px] text-slate-400">{e.employeeNumber}</div>
                </button>
              ))}
              {filtered.length === 0 && (
                <div className="flex h-24 items-center justify-center text-xs text-slate-400">No employees</div>
              )}
            </div>
          </div>

          {/* Main content */}
          <div className="min-w-0 flex-1 overflow-y-auto p-4">
            {stale && <TableProgressBar />}
            {!employeeId ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-slate-300">
                <FaFileAlt size={40} />
                <p className="text-sm font-black">Select an employee</p>
                <p className="text-xs text-slate-400">Then choose a year to generate their P9 form</p>
              </div>
            ) : showSpinner ? (
              <div className={`flex h-40 items-center justify-center text-sm text-slate-400 ${spinnerVisible ? '' : 'invisible'}`}>Loading P9 data…</div>
            ) : !data || months.length === 0 ? (
              <div className="flex h-40 flex-col items-center justify-center gap-2 text-slate-400">
                <FaFileAlt size={24} />
                <p className="text-sm font-semibold">No payroll data for {year}</p>
                <p className="text-xs">This employee has no processed payslips for {year}</p>
              </div>
            ) : (
              <div className={`employee-print-area${stale ? ` ${STALE_BODY_CLASS}` : ''}`}>
                <PrintLetterhead
                  variant="document"
                  docLabel="Human Resource · P9 Tax Certificate"
                  docTitle={`Tax Year ${data.year} — ${emp?.surname} ${emp?.otherNames}`}
                  printedDate={false}
                />

                {/* P9 Document */}
                <div className="mx-auto max-w-3xl">
                  <div className="rounded-2xl border border-slate-200 bg-white shadow-lg overflow-hidden print-card">

                    {/* Document header */}
                    <div className="bg-[#0B3B2E] px-8 py-5 text-white">
                      <div className="flex items-start justify-between">
                        <div>
                          <div className="text-[10px] font-black uppercase tracking-[0.3em] text-emerald-300">P9 Tax Deduction Card</div>
                          <div className="text-2xl font-black mt-0.5">Tax Year {data.year}</div>
                          <div className="text-xs text-emerald-200 mt-1">Kenya Revenue Authority — Annual Return</div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] font-black uppercase tracking-widest text-emerald-300">Employee No.</div>
                          <div className="text-xl font-black">{emp?.employeeNumber}</div>
                          {emp?.kraPin && (
                            <div className="text-xs font-mono text-emerald-200 mt-1">KRA: {emp.kraPin}</div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Employee details */}
                    <div className="border-b border-slate-100 bg-slate-50 px-8 py-4">
                      <div className="grid grid-cols-3 gap-4">
                        <div>
                          <div className="text-[9px] font-black uppercase tracking-widest text-slate-400">Employee Name</div>
                          <div className="text-sm font-black text-slate-900">{emp?.surname} {emp?.otherNames}</div>
                        </div>
                        <div>
                          <div className="text-[9px] font-black uppercase tracking-widest text-slate-400">Department</div>
                          <div className="text-sm font-semibold text-slate-700">{emp?.department?.name || '—'}</div>
                        </div>
                        <div>
                          <div className="text-[9px] font-black uppercase tracking-widest text-slate-400">Designation</div>
                          <div className="text-sm font-semibold text-slate-700">{emp?.designation?.name || '—'}</div>
                        </div>
                      </div>
                    </div>

                    {/* Monthly breakdown */}
                    <div className="px-8 py-5">
                      <div className="mb-3 text-[10px] font-black uppercase tracking-widest text-slate-500">Monthly Tax Deductions — {data.year}</div>
                      <table className="w-full text-[11px] border-collapse">
                        <thead>
                          <tr className="bg-[#0B3B2E] text-white">
                            <th className="py-1 px-2 text-left font-bold border-r border-white/10">Month</th>
                            <th className="py-1 px-2 text-right font-bold border-r border-white/10">Gross</th>
                            <th className="py-1 px-2 text-right font-bold border-r border-white/10">Personal Relief</th>
                            <th className="py-1 px-2 text-right font-bold border-r border-white/10">PAYE</th>
                            <th className="py-1 px-2 text-right font-bold border-r border-white/10">SHA</th>
                            <th className="py-1 px-2 text-right font-bold border-r border-white/10">NSSF</th>
                            <th className="py-1 px-2 text-right font-bold border-r border-white/10">AHL</th>
                            <th className="py-1 px-2 text-right font-bold border-r border-white/10">Net Pay</th>
                            <th className="py-1 px-2 text-center font-bold">Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {months.map((m, i) => (
                            <tr key={m.month} className={`border-b border-gray-100 ${i % 2 === 0 ? 'bg-white hover:bg-blue-50/40' : 'bg-slate-50/60 hover:bg-blue-50/40'}`}>
                              <td className="py-1 px-2 font-black text-slate-900 border-r border-gray-100">{m.label}</td>
                              <td className="py-1 px-2 text-right text-slate-700 border-r border-gray-100">{fmtKES(m.grossSalary)}</td>
                              <td className="py-1 px-2 text-right text-emerald-600 border-r border-gray-100">({fmtKES(m.personalRelief)})</td>
                              <td className="py-1 px-2 text-right font-semibold text-rose-600 border-r border-gray-100">{fmtKES(m.paye)}</td>
                              <td className="py-1 px-2 text-right text-rose-500 border-r border-gray-100">{fmtKES(m.nhif)}</td>
                              <td className="py-1 px-2 text-right text-rose-500 border-r border-gray-100">{fmtKES(m.nssf)}</td>
                              <td className="py-1 px-2 text-right text-rose-500 border-r border-gray-100">{fmtKES(m.ahl)}</td>
                              <td className="py-1 px-2 text-right font-black text-emerald-700 border-r border-gray-100">{fmtKES(m.netSalary)}</td>
                              <td className="py-1 px-2 text-center text-[10px] font-black">
                                <span className={STATUS_STYLE[m.status] || 'text-slate-400'}>{m.status}</span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="border-t-2 border-slate-300 bg-slate-50">
                            <td className="py-1.5 px-2 text-[10px] font-black uppercase tracking-widest text-slate-500">Annual Total</td>
                            <td className="py-1.5 px-2 text-right font-black text-slate-900">{fmtKES(totals.grossSalary)}</td>
                            <td className="py-1.5 px-2 text-right font-black text-emerald-600">({fmtKES(totals.personalRelief)})</td>
                            <td className="py-1.5 px-2 text-right font-black text-rose-700">{fmtKES(totals.paye)}</td>
                            <td className="py-1.5 px-2 text-right font-black text-rose-600">{fmtKES(totals.nhif)}</td>
                            <td className="py-1.5 px-2 text-right font-black text-rose-600">{fmtKES(totals.nssf)}</td>
                            <td className="py-1.5 px-2 text-right font-black text-rose-600">{fmtKES(totals.ahl)}</td>
                            <td className="py-1.5 px-2 text-right font-black text-emerald-700">{fmtKES(totals.netSalary)}</td>
                            <td />
                          </tr>
                        </tfoot>
                      </table>
                    </div>

                    {/* Annual summary boxes */}
                    <div className="border-t border-slate-100 bg-slate-50 px-8 py-4">
                      <div className="grid grid-cols-3 gap-4">
                        <div className="rounded-lg border border-slate-200 bg-white p-3">
                          <div className="text-[9px] font-black uppercase tracking-widest text-slate-400">Annual Gross Income</div>
                          <div className="text-base font-black text-slate-900 mt-0.5">{fmtKES(totals.grossSalary)}</div>
                        </div>
                        <div className="rounded-lg border border-rose-100 bg-rose-50 p-3">
                          <div className="text-[9px] font-black uppercase tracking-widest text-rose-400">Total PAYE Deducted</div>
                          <div className="text-base font-black text-rose-700 mt-0.5">{fmtKES(totals.paye)}</div>
                        </div>
                        <div className="rounded-lg border border-emerald-100 bg-emerald-50 p-3">
                          <div className="text-[9px] font-black uppercase tracking-widest text-emerald-500">Total Net Pay</div>
                          <div className="text-base font-black text-emerald-700 mt-0.5">{fmtKES(totals.netSalary)}</div>
                        </div>
                      </div>
                    </div>

                    {/* Footer */}
                    <div className="px-8 py-3 bg-slate-50 border-t border-slate-100">
                      <div className="flex items-center justify-between text-[9px] text-slate-400">
                        <span>This is a computer-generated P9 certificate and does not require a signature.</span>
                        <span>Generated: {new Date().toLocaleDateString('en-KE', { day: 'numeric', month: 'long', year: 'numeric' })}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}

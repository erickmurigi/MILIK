// Payslip printout on the shared print kit: company letterhead, employee card, earnings / deductions side by side, net pay
// banner with the amount in words, footer and the "Powered by Milik" stamp. Used by HR/Payslip.jsx and ESS/ESSPayslips.jsx.
import {
  BRAND, escapeHtml, formatMoney, formatDate, amountInWords, getCompanyDetails,
  letterheadHtml, footerHtml, wrapPage, pageBoxCss, openPrintWindow, writeAndPrint,
} from "./printKit";

const money = (v) => `KES ${formatMoney(v)}`;

const PAYSLIP_CSS = `
  .emp { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px 18px; border-bottom: 1px solid ${BRAND.line}; padding: 0 0 12px; margin-bottom: 18px; }
  .emp h4 { grid-column: 1 / -1; font-size: 8px; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; color: ${BRAND.green}; }
  .emp-l { font-size: 8px; font-weight: 600; letter-spacing: .12em; text-transform: uppercase; color: ${BRAND.muted}; }
  .emp-v { font-size: 10.5px; font-weight: 600; color: ${BRAND.ink}; }
  .emp-v.mono { font-variant-numeric: tabular-nums; letter-spacing: .02em; }
  .pay { display: grid; grid-template-columns: 1fr 1fr; gap: 28px; align-items: start; }
  table.pt { width: 100%; border-collapse: collapse; font-size: 10px; }
  table.pt thead th { color: ${BRAND.green}; text-align: left; padding: 0 0 6px; font-size: 8px; font-weight: 700; text-transform: uppercase; letter-spacing: .12em; border-bottom: 1.5px solid ${BRAND.green}; }
  table.pt thead th.num { text-align: right; }
  table.pt td { padding: 6px 0; border-bottom: 1px solid ${BRAND.line}; }
  table.pt td.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  table.pt td.neg { color: #b91c1c; }
  table.pt tfoot td { padding: 7px 0; font-weight: 700; color: ${BRAND.ink}; border-top: 1.5px solid ${BRAND.ink}; border-bottom: 3px double ${BRAND.ink}; }
  table.pt tfoot td.neg { color: #b91c1c; }
  table.pt tr { page-break-inside: avoid; }
  .net { display: flex; justify-content: space-between; align-items: center; gap: 16px; background: ${BRAND.green}; color: #fff; padding: 12px 16px; margin: 20px 0 6px; page-break-inside: avoid; }
  .net-l { font-size: 9px; font-weight: 600; letter-spacing: .14em; text-transform: uppercase; color: rgba(255,255,255,.8); }
  .net-v { font-size: 22px; font-weight: 700; font-variant-numeric: tabular-nums; margin-top: 2px; }
  .net-info { text-align: right; font-size: 9.5px; color: rgba(255,255,255,.85); line-height: 1.55; }
  .net-info b { color: #fff; }
  .words { margin-bottom: 14px; font-size: 9px; color: #4b5563; text-align: right; page-break-inside: avoid; }
  .words b { font-weight: 400; }
  .words i { font-style: normal; font-weight: 600; color: ${BRAND.ink}; }
  .verify { font-size: 8.5px; color: #9ca3af; margin-top: 8px; text-align: center; }
`;

/**
 * spec: { company, payslip, snapshot, periodLabel, periodStatus }
 * payslip: { basicSalary, allowances[{name,amount}], paye, nhif, nssf, ahl, otherDeductions[{name,amount}], grossSalary, totalDeductions, netSalary }
 * snapshot: { name, employeeNumber, department, designation, kraPin, nhifNo, nssfNo, paymentMethod, bankName, bankAccountNumber, mpesaNumber }
 */
export const payslipPageHtml = ({ company, payslip: ps, snapshot: snap = {}, periodLabel = "", periodStatus = "" }) => {
  const co = getCompanyDetails(company);
  const empName = snap.name || "Employee";
  const empNo = snap.employeeNumber || "";
  const docNumber = [periodLabel, empNo].filter(Boolean).join(" · ");

  const earnings = [{ name: "Basic Salary", amount: ps.basicSalary }, ...(ps.allowances || [])];
  const deductions = [
    ps.paye > 0 && { name: "PAYE (Tax)", amount: ps.paye },
    ps.nhif > 0 && { name: "SHA / NHIF", amount: ps.nhif },
    ps.nssf > 0 && { name: "NSSF", amount: ps.nssf },
    ps.ahl > 0 && { name: "Housing Levy (AHL)", amount: ps.ahl },
    ...(ps.otherDeductions || []),
  ].filter(Boolean);

  const field = (label, value, mono) => value ? `<div><div class="emp-l">${escapeHtml(label)}</div><div class="emp-v${mono ? " mono" : ""}">${escapeHtml(value)}</div></div>` : "";
  const rows = (list, tone = "") => list.map((r) => `<tr><td>${escapeHtml(r.name)}</td><td class="num ${tone}">${escapeHtml(money(r.amount))}</td></tr>`).join("")
    || `<tr><td colspan="2" style="text-align:center;color:#94a3b8;padding:14px">None</td></tr>`;

  const statusTone = periodStatus === "Paid" ? "success" : periodStatus === "Approved" ? "info" : "neutral";
  const body = `
    ${letterheadHtml(company, {
      title: "Payslip", printed: false,
      status: periodStatus ? { label: periodStatus, tone: statusTone } : null,
      meta: [["Pay period", periodLabel || "—"], ["Employee no.", empNo || "—"], ["Date", formatDate(new Date())]],
    })}
    <div class="emp">
      <h4>Employee</h4>
      ${field("Employee Name", empName)}
      ${field("Employee No.", empNo, true)}
      ${field("Department", snap.department || "—")}
      ${field("Designation", snap.designation || "—")}
      ${field("KRA PIN", snap.kraPin, true)}
      ${field("SHA No.", snap.nhifNo, true)}
      ${field("NSSF No.", snap.nssfNo, true)}
    </div>
    <div class="pay">
      <table class="pt"><thead><tr><th>Earnings</th><th class="num">Amount</th></tr></thead>
        <tbody>${rows(earnings)}</tbody>
        <tfoot><tr><td>Gross Salary</td><td class="num">${escapeHtml(money(ps.grossSalary))}</td></tr></tfoot></table>
      <table class="pt"><thead><tr><th>Deductions</th><th class="num">Amount</th></tr></thead>
        <tbody>${rows(deductions)}</tbody>
        <tfoot><tr><td class="neg">Total Deductions</td><td class="num neg">${escapeHtml(money(ps.totalDeductions))}</td></tr></tfoot></table>
    </div>
    <div class="net">
      <div><div class="net-l">Net Pay</div><div class="net-v">${escapeHtml(money(ps.netSalary))}</div></div>
      ${snap.paymentMethod ? `<div class="net-info"><b>${escapeHtml(snap.paymentMethod)}</b>${snap.bankName ? `<br>${escapeHtml(snap.bankName)}` : ""}${snap.bankAccountNumber ? `<br>${escapeHtml(snap.bankAccountNumber)}` : ""}${snap.mpesaNumber ? `<br>${escapeHtml(snap.mpesaNumber)}` : ""}</div>` : ""}
    </div>
    <div class="words"><b>Net pay in words: </b><i>${escapeHtml(amountInWords(ps.netSalary, co.currency))}</i></div>
    <div class="verify">This is a computer-generated payslip and requires no signature. Confidential — for ${escapeHtml(empName)} only.</div>
    ${footerHtml(company, { left: `${co.name}${docNumber ? ` · ${docNumber}` : ""}`, right: `${empName}${empNo ? ` · ${empNo}` : ""}` })}`;

  return wrapPage({
    title: `Payslip — ${empName}${periodLabel ? ` — ${periodLabel}` : ""}`,
    css: PAYSLIP_CSS,
    body,
    pageCss: pageBoxCss({ size: "A4", margin: "12mm 14mm 16mm", left: co.name }),
  });
};

/** Opens the print window and prints the payslip; returns the window, or null when pop-ups are blocked. */
export const printPayslipDocument = (spec) => {
  const win = openPrintWindow(null, "width=980,height=1100");
  if (!win) return null;
  return writeAndPrint(win, payslipPageHtml(spec));
};

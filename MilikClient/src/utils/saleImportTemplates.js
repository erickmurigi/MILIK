// Property Sales imports — Owners, Agents, Projects, Leads.
// One spec per record type drives both the downloadable template (Data / Instructions & Examples / Valid
// Values sheets, the same layout as the Listings and Buyers templates) and the file parser. The parser
// only checks what can't depend on company settings (required cells, numbers, dates, email shape, fixed
// value lists); the server re-checks everything, including company-configurable sources/stages and the
// agents, owners and projects a row names.
import * as XLSX from "xlsx";

const strip = (v) => {
  const s = String(v ?? "").trim();
  return /^-+$|^n\/a$|^na$|^none$/i.test(s) ? "" : s;
};
const headerKey = (h) => String(h ?? "").replace(/\*/g, "").trim().toLowerCase();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^(\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{4})$/;

// column: { header, key, required?, type?: "text"|"number"|"email"|"date"|"enum", values?, wch?, help }
const SPECS = {
  owners: {
    title: "SALE OWNERS",
    file: "Sale_Owners",
    label: "fullName",
    columns: [
      { header: "Full Name", key: "fullName", required: true, wch: 28, help: "Owner's full legal name" },
      { header: "Phone", key: "phone", wch: 18, help: "Contact phone, e.g. 0712345678" },
      { header: "Email", key: "email", type: "email", wch: 28, help: "Email address" },
      { header: "National ID / Passport", key: "idNumber", wch: 20, help: "ID or passport number (used to spot duplicates)" },
      { header: "Bank Name", key: "bankName", wch: 20, help: "Bank for owner payouts" },
      { header: "Branch", key: "branchName", wch: 18, help: "Bank branch" },
      { header: "Account Name", key: "accountName", wch: 24, help: "Name on the bank account" },
      { header: "Account Number", key: "accountNumber", wch: 20, help: "Bank account number" },
      { header: "M-Pesa Number", key: "mobileNumber", wch: 16, help: "Mobile money number for payouts" },
      { header: "Status", key: "status", type: "enum", values: ["active", "inactive"], wch: 12, help: "active or inactive (default: active)" },
      { header: "Notes", key: "notes", wch: 36, help: "Remarks" },
    ],
    examples: [
      ["Grace Njeri", "0712345678", "grace@email.com", "23456789", "KCB", "Thika Road", "Grace Njeri", "1234567890", "0712345678", "active", "Owns Kitengela land"],
      ["Peter Otieno", "0722345678", "", "A1234567", "", "", "", "", "0722345678", "active", ""],
    ],
    notes: ["Full Name is the only required field", "Owners already in Milik (same ID, phone or email) are skipped, not duplicated"],
  },
  agents: {
    title: "SALE AGENTS",
    file: "Sale_Agents",
    label: "fullName",
    columns: [
      { header: "Full Name", key: "fullName", required: true, wch: 28, help: "Agent's full name" },
      { header: "Phone", key: "phone", wch: 18, help: "Contact phone" },
      { header: "Email", key: "email", type: "email", wch: 28, help: "Email address" },
      { header: "National ID / Passport", key: "idNumber", wch: 20, help: "ID or passport number (used to spot duplicates)" },
      { header: "Agent Type", key: "agentType", type: "enum", values: ["broker", "employee"], wch: 12, help: "broker (outside agent, withholding tax deducted) or employee (staff, commission paid with salary, no withholding tax) — default: broker" },
      { header: "Commission Type", key: "commissionType", type: "enum", values: ["percentage", "flat"], wch: 16, help: "percentage or flat (default: percentage)" },
      { header: "Commission Rate", key: "commissionRate", type: "number", wch: 16, help: "e.g. 3 for 3%, or a flat KES amount (default: 3)" },
      { header: "Status", key: "status", type: "enum", values: ["active", "inactive"], wch: 12, help: "active or inactive (default: active)" },
      { header: "Notes", key: "notes", wch: 36, help: "Remarks" },
    ],
    examples: [
      ["Jane Wanjiru", "0711222333", "jane@agency.co.ke", "34567890", "broker", "percentage", "3", "active", "Kitengela team"],
      ["Brian Mutua", "0733444555", "", "", "employee", "flat", "50000", "active", "Sales staff"],
    ],
    notes: ["Full Name is the only required field", "Agents already in Milik (same ID, phone or email) are skipped, not duplicated", "Import agents before projects, units and leads that name them"],
  },
  projects: {
    title: "SALE PROJECTS",
    file: "Sale_Projects",
    label: "name",
    columns: [
      { header: "Project Name", key: "name", required: true, wch: 30, help: "Unique name, e.g. 'Kitengela Phase 2'" },
      { header: "Description", key: "description", wch: 36, help: "Short description" },
      { header: "Location", key: "location", wch: 22, help: "Estate or area — new units inherit it" },
      { header: "Town", key: "town", wch: 16, help: "Nearest town" },
      { header: "County", key: "county", wch: 16, help: "County" },
      { header: "Country", key: "country", wch: 12, help: "Defaults to Kenya" },
      { header: "Currency", key: "currency", wch: 10, help: "Defaults to KES" },
      { header: "Owner", key: "owner", wch: 22, help: "Owner's full name or owner number (e.g. OWN001) — must already exist and be active" },
      { header: "Agent", key: "agent", wch: 22, help: "Agent's full name or agent number (e.g. AGT001) — must already exist and be active" },
      { header: "Launch Date", key: "launchDate", type: "date", wch: 14, help: "e.g. 2026-12-31 or 31/12/2026" },
      { header: "Target Units", key: "targetUnits", type: "number", wch: 12, help: "Number of units planned" },
      { header: "Target Value", key: "targetValue", type: "number", wch: 16, help: "Planned total sales value" },
      { header: "Status", key: "status", type: "enum", values: ["active", "archived"], wch: 12, help: "active or archived (default: active)" },
      { header: "Notes", key: "notes", wch: 36, help: "Remarks" },
    ],
    examples: [
      ["Kitengela Phase 2", "50x100 plots with title deeds", "Acacia Estate", "Kitengela", "Kajiado", "Kenya", "KES", "Grace Njeri", "AGT001", "2026-12-01", "120", "102000000", "active", ""],
    ],
    notes: [
      "Project Name is the only required field; names must be unique",
      "Import owners and agents first, then projects, then the units (Listings import, Project column)",
    ],
  },
  leads: {
    title: "SALE LEADS",
    file: "Sale_Leads",
    label: "fullName",
    columns: [
      { header: "Full Name", key: "fullName", required: true, wch: 26, help: "Prospect's name" },
      { header: "Phone", key: "phone", wch: 18, help: "Phone or Email is required (used to spot duplicates)" },
      { header: "Email", key: "email", type: "email", wch: 26, help: "Phone or Email is required" },
      { header: "Source", key: "source", wch: 16, help: "walk_in, referral, online, social_media, agent, cold_call, other — or one of your own from Sale Settings (default: walk_in)" },
      { header: "Status", key: "status", wch: 16, help: "new, contacted, qualified, site_visited, proposal_sent, negotiating, lost — or one of your pipeline stages (default: new)" },
      { header: "Agent", key: "agent", wch: 22, help: "Agent's full name or agent number (e.g. AGT001)" },
      { header: "Budget Min", key: "budgetMin", type: "number", wch: 14, help: "Lowest budget (KES)" },
      { header: "Budget Max", key: "budgetMax", type: "number", wch: 14, help: "Highest budget (KES)" },
      { header: "Next Follow-up Date", key: "nextFollowUpDate", type: "date", wch: 18, help: "e.g. 2026-12-31 or 31/12/2026" },
      { header: "Lost Reason", key: "lostReason", wch: 24, help: "Only for leads with Status lost" },
      { header: "Notes", key: "notes", wch: 36, help: "Remarks" },
    ],
    examples: [
      ["Samuel Kiptoo", "0700111222", "", "referral", "contacted", "Jane Wanjiru", "800000", "1200000", "2026-12-05", "", "Wants a corner plot"],
      ["Aisha Mohamed", "", "aisha@email.com", "online", "new", "", "", "", "", "", ""],
    ],
    notes: [
      "Full Name plus a Phone or Email are required",
      "Leads already in Milik (same phone or email) are skipped, not duplicated",
      "Converted leads can't be imported — import those people as buyers instead",
    ],
  },
};

export const downloadSaleImportTemplate = (kind) => {
  const spec = SPECS[kind];
  const headers = spec.columns.map((c) => (c.required ? `${c.header} *` : c.header));

  const dataSheet = XLSX.utils.aoa_to_sheet([headers]);
  dataSheet["!cols"] = spec.columns.map((c) => ({ wch: c.wch || 16 }));

  const required = spec.columns.filter((c) => c.required);
  const optional = spec.columns.filter((c) => !c.required);
  const instructions = XLSX.utils.aoa_to_sheet([
    [`${spec.title} IMPORT INSTRUCTIONS`],
    [""],
    ["REQUIRED FIELDS (marked with *)"],
    ...required.map((c) => [`• ${c.header}: ${c.help}`]),
    [""],
    ["OPTIONAL FIELDS (leave blank or use – if not available)"],
    ...optional.map((c) => [`• ${c.header}: ${c.help}`]),
    [""],
    ["EXAMPLE DATA"],
    [""],
    headers,
    ...spec.examples,
    [""],
    ["IMPORTANT NOTES"],
    ["• Do not rename columns in the Data sheet"],
    ...spec.notes.map((n) => [`• ${n}`]),
    ["• Maximum 1000 rows per import"],
  ]);
  instructions["!cols"] = [{ wch: 90 }];

  const enumCols = spec.columns.filter((c) => c.type === "enum");
  const validValues = XLSX.utils.aoa_to_sheet([
    ["VALID VALUES"],
    ...enumCols.flatMap((c) => [[""], [`${c.header}:`], ...c.values.map((v) => [v])]),
  ]);
  validValues["!cols"] = [{ wch: 30 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, dataSheet, "Data");
  XLSX.utils.book_append_sheet(wb, instructions, "Instructions & Examples");
  if (enumCols.length) XLSX.utils.book_append_sheet(wb, validValues, "Valid Values");

  const buf = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `MILIK_${spec.file}_Import_Template_${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

export const parseSaleImportFile = (kind, file) =>
  new Promise((resolve, reject) => {
    const spec = SPECS[kind];
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        // cellDates + dateNF: real Excel date cells arrive as yyyy-mm-dd text, typed text stays as typed
        const wb = XLSX.read(new Uint8Array(e.target.result), { type: "array", cellDates: true });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(ws, { raw: false, defval: "", dateNF: "yyyy-mm-dd" });
        if (!rows.length) { reject(new Error("No data found in file")); return; }

        const valid = [];
        const errors = [];
        rows.forEach((row, i) => {
          const byHeader = new Map(Object.keys(row).map((h) => [headerKey(h), row[h]]));
          const out = {};
          const rowErrors = [];
          for (const c of spec.columns) {
            const v = strip(byHeader.get(headerKey(c.header)) ?? byHeader.get(c.key.toLowerCase()));
            if (c.required && !v) { rowErrors.push(`${c.header} is required`); continue; }
            if (!v) { out[c.key] = ""; continue; }
            if (c.type === "number") {
              const n = Number(v.replace(/,/g, ""));
              if (!Number.isFinite(n) || n < 0) rowErrors.push(`${c.header} must be a number of 0 or more`);
              else out[c.key] = n;
            } else if (c.type === "email") {
              const email = v.toLowerCase();
              if (!EMAIL_RE.test(email)) rowErrors.push(`Invalid ${c.header}`);
              else out[c.key] = email;
            } else if (c.type === "date") {
              if (!DATE_RE.test(v)) rowErrors.push(`${c.header} must be a date like 2026-12-31 or 31/12/2026`);
              else out[c.key] = v;
            } else if (c.type === "enum") {
              const lower = v.toLowerCase();
              if (!c.values.includes(lower)) rowErrors.push(`Invalid ${c.header}: ${v} (${c.values.join(" / ")})`);
              else out[c.key] = lower;
            } else {
              out[c.key] = v;
            }
          }
          if (kind === "leads" && !out.phone && !out.email) rowErrors.push("Phone or Email is required");

          const label = out[spec.label] || "";
          if (rowErrors.length) errors.push({ row: i + 2, [spec.label]: label, errors: rowErrors });
          else valid.push(out);
        });

        resolve({ valid, errors, total: rows.length, validCount: valid.length, errorCount: errors.length });
      } catch (err) {
        reject(new Error(`Failed to parse file: ${err.message}`));
      }
    };
    reader.onerror = () => reject(new Error("Failed to read file"));
    reader.readAsArrayBuffer(file);
  });

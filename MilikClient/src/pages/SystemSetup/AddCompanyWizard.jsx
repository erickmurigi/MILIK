import React, { useEffect, useMemo, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { selectCurrentUser } from "../../redux/selectors";
import { toast } from "react-toastify";
import {
  FaBoxes,
  FaBuilding,
  FaCalculator,
  FaCar,
  FaHandshake,
  FaBalanceScale,
  FaImage,
  FaShieldAlt,
  FaStore,
  FaUsers,
} from "react-icons/fa";
import Spinner from "../../components/common/Spinner";
import { adminRequests } from "../../utils/requestMethods";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import AppSelect from "../../components/common/AppSelect";
import { createCompany, getCompany, updateCompany } from "../../redux/apiCalls";
import {
  applyCompanyModeBaseModules,
  COMPANY_OPERATING_MODES,
  normalizeCompanyModules,
  normalizeCompanyOperatingMode,
} from "../../utils/companyModules";

// ─── House form standard (see reference_milik_ui_standard.md) — local copy, same as AddLandlord.jsx ───
const inputClass = (hasError = false) =>
  `h-7 w-full border bg-white px-2.5 text-sm text-slate-900 placeholder:text-slate-500 outline-none transition focus:ring-1 ${
    hasError
      ? "border-red-500 focus:border-red-500 focus:ring-red-500/20"
      : "border-slate-300 focus:border-[#0B3B2E] focus:ring-[#0B3B2E]/20"
  }`;
const labelClass = "mb-1 block text-xs font-bold text-slate-900";
const Required = () => <span className="ml-0.5 font-black text-red-600">*</span>;
const FieldError = ({ error }) => (error ? <p className="mt-0.5 text-[11px] font-semibold text-red-600">{error}</p> : null);
const Section = ({ title, right, children, className = "" }) => (
  <div className={`border border-slate-200 bg-white ${className}`}>
    <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1.5">
      <h3 className="text-[11px] font-black uppercase tracking-wide text-slate-800">{title}</h3>
      {right}
    </div>
    <div className="p-2.5">{children}</div>
  </div>
);

// ─── Constants ───────────────────────────────────────────────────────────────

const LOGO_MAX_BYTES = 1 * 1024 * 1024;

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const MODULE_OPTIONS = [
  { key: "propertyManagement", label: "Property Management", description: "Properties, units, landlords, tenants and leases.", icon: FaBuilding },
  { key: "accounts",     label: "Accounting",          description: "General ledger, journals, vouchers and financial reports.",                  icon: FaCalculator },
  { key: "propertySale", label: "Property Sales",      description: "Land and property listings, buyers, deals, payments and agent commissions.", icon: FaBuilding },
  { key: "hr",           label: "Human Resource",      description: "Employee records, leave management, payroll processing and HR reporting.",   icon: FaUsers },
  { key: "inventory",    label: "Inventory",           description: "Stock tracking, requisitions and inventory valuation.",                      icon: FaBoxes },
  { key: "pos",          label: "POS",                 description: "Point-of-sale sales and retail outlet management.",                          icon: FaStore },
  { key: "carwash",      label: "MILIK Car Wash",      description: "Wash jobs, services, payments, staff and daily car wash operations.",         icon: FaCar },
  { key: "clients",      label: "Contract Management", description: "Client management, contracts, invoices and billing.",                        icon: FaHandshake },
  { key: "legal",        label: "Legal",               description: "Law firms: matters, court diary, time, fee notes and client account. Includes Contract Management.", icon: FaBalanceScale },
];

const COMPANY_MODE_OPTIONS = [
  { key: COMPANY_OPERATING_MODES.PROPERTY_MANAGER,       label: "Property Manager",       description: "Manages properties on behalf of landlords. Full landlord statement and commission flows enabled." },
  { key: COMPANY_OPERATING_MODES.SELF_MANAGING_LANDLORD, label: "Self-Managing Landlord", description: "Landlord manages their own properties directly. Simplified workflow without commission structures." },
  { key: COMPANY_OPERATING_MODES.REAL_ESTATE_AGENCY,     label: "Real Estate Agency",     description: "Property sales focus — listings, buyers, offers, deals and commissions." },
  { key: COMPANY_OPERATING_MODES.HOSPITALITY,            label: "Hospitality / Hotel",    description: "Short-stay lodging, hotel rooms, front-office check-in/out and occupancy management." },
  { key: COMPANY_OPERATING_MODES.CARWASH,                label: "Car Wash Business",      description: "Service bays, wash packages, branch management and M-Pesa C2B payments." },
  { key: COMPANY_OPERATING_MODES.SACCO,                  label: "SACCO / Cooperative",   description: "Member shares, savings, loans and cooperative governance workflows." },
  { key: COMPANY_OPERATING_MODES.RETAIL,                 label: "Retail / POS",           description: "Point-of-sale, stock management, inventory tracking and sales reporting." },
  { key: COMPANY_OPERATING_MODES.SECURITY_SERVICES,      label: "Security Services",      description: "Guard deployment, client contracts, incident reporting and patrol management." },
  { key: COMPANY_OPERATING_MODES.ACADEMIC,               label: "Academic Institution",   description: "Schools, colleges and universities — student records, fees and academic workflows." },
  { key: COMPANY_OPERATING_MODES.FACILITY_MANAGEMENT,    label: "Facility Management",    description: "Maintenance scheduling, asset tracking and facility service-level management." },
  { key: COMPANY_OPERATING_MODES.TELCO_DEALERSHIP,       label: "Telco Dealership",       description: "Telecom product sales, airtime, SIM activations and dealer commission tracking." },
  { key: COMPANY_OPERATING_MODES.HR_SERVICES,            label: "HR / Payroll Services",  description: "Employee records, leave management, payroll processing and HR reporting." },
  { key: COMPANY_OPERATING_MODES.PROJECT_MANAGEMENT,     label: "Project Management",     description: "Project planning, task tracking, milestones and resource allocation." },
  { key: COMPANY_OPERATING_MODES.ASSET_VALUATION,        label: "Asset Valuation",        description: "Property and asset valuations, valuation reports and client management." },
  { key: COMPANY_OPERATING_MODES.OTHER,                  label: "Other",                  description: "General business workspace for companies that do not fit a specific category above." },
];

const ALL_MODULE_KEYS = [
  "propertyManagement", "accounts", "inventory",
  "telcoDealership", "procurement", "hr", "facilityManagement",
  "hotelManagement", "propertySale", "frontOffice", "dms",
  "academics", "projectManagement", "assetValuation", "pos",
  "carwash", "clients", "legal",
];

const buildInitialModules = () =>
  ALL_MODULE_KEYS.reduce((acc, key) => { acc[key] = false; return acc; }, {});

const CURRENT_YEAR = new Date().getFullYear();
const FISCAL_YEARS = Array.from({ length: 10 }, (_, i) => CURRENT_YEAR - 2 + i);

const INITIAL_STATE = {
  companyName: "",
  registrationNo: "",
  taxPIN: "",
  taxExemptCode: "",
  postalAddress: "",
  country: "Kenya",
  town: "",
  roadStreet: "",
  baseCurrency: "KES",
  taxRegime: "VAT",
  fiscalStartMonth: "January",
  fiscalStartYear: CURRENT_YEAR,
  operationPeriodType: "Monthly",
  email: "",
  phoneNo: "",
  slogan: "",
  logo: "",
  companyMode: COMPANY_OPERATING_MODES.OTHER,
  modules: applyCompanyModeBaseModules(buildInitialModules(), COMPANY_OPERATING_MODES.OTHER),
};

// Only VAT / VAT Exempt / No Tax are offered going forward — a company edited here with a legacy
// value (e.g. "GST", saved before this was tightened) falls back to VAT for display rather than
// showing an option the dropdown no longer offers.
const TAX_REGIME_OPTIONS = ["VAT", "VAT Exempt", "No Tax"];
const normalizeTaxRegimeForDisplay = (value) => (TAX_REGIME_OPTIONS.includes(value) ? value : "VAT");

const mapCompanyToForm = (company = {}) => ({
  companyName: company.companyName || "",
  registrationNo: company.registrationNo || "",
  taxPIN: company.taxPIN || "",
  taxExemptCode: company.taxExemptCode || "",
  postalAddress: company.postalAddress || "",
  country: company.country || "Kenya",
  town: company.town || "",
  roadStreet: company.roadStreet || "",
  baseCurrency: company.baseCurrency || "KES",
  taxRegime: normalizeTaxRegimeForDisplay(company.taxRegime),
  fiscalStartMonth: company.fiscalStartMonth || "January",
  fiscalStartYear: company.fiscalStartYear || CURRENT_YEAR,
  operationPeriodType: company.operationPeriodType || "Monthly",
  email: company.email || "",
  phoneNo: company.phoneNo || "",
  slogan: company.slogan || "",
  logo: company.logo || "",
  companyMode: normalizeCompanyOperatingMode(company.companyMode),
  modules: applyCompanyModeBaseModules(
    { ...buildInitialModules(), ...normalizeCompanyModules(company) },
    normalizeCompanyOperatingMode(company.companyMode)
  ),
});

const readFileAsDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

const isValidEmailFormat = (value = "") =>
  /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value).trim());

const getApiErrorMessage = (error, fallback = "Failed to save company") => {
  const data = error?.response?.data || {};
  const firstFieldError = Array.isArray(data.errors) && data.errors.length
    ? data.errors.find((item) => item?.message)?.message
    : "";
  return firstFieldError || data.message || data.error || error?.message || fallback;
};

// ─── Component ────────────────────────────────────────────────────────────────

const AddCompanyWizard = () => {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const { id } = useParams();
  const fileInputRef = useRef(null);
  const isEditMode = Boolean(id);
  const currentUser = useSelector(selectCurrentUser);
  const isSystemAdmin = Boolean(currentUser?.isSystemAdmin || currentUser?.superAdminAccess);

  const [formData, setFormData] = useState(INITIAL_STATE);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(isEditMode);
  const [errors, setErrors] = useState({});

  const pageTitle = isEditMode ? "Edit Company" : "Register Company";

  const selectedModulesCount = useMemo(
    () => MODULE_OPTIONS.filter((m) => formData.modules?.[m.key]).length,
    [formData.modules]
  );

  useEffect(() => {
    if (!isEditMode) return;
    let active = true;
    const load = async () => {
      setLoading(true);
      setErrors({});
      try {
        // Read the company straight from the API. The redux getCompany makes it the ACTIVE company,
        // which switched the admin's whole session into the company being edited and reloaded every
        // tab (this page included), so Edit Company spun forever.
        const res = await adminRequests.get(`/companies/${id}`);
        const company = res.data?.company || res.data;
        if (active && company?._id) setFormData(mapCompanyToForm(company));
      } catch (err) {
        if (active) toast.error(err?.response?.data?.message || err?.message || "Failed to load company");
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => { active = false; };
  }, [dispatch, id, isEditMode]);

  useEffect(() => {
    if (location.state?.tabTitle !== pageTitle) {
      navigate(location.pathname, { replace: true, state: { ...(location.state || {}), tabTitle: pageTitle } });
    }
  }, [location.pathname, location.state, navigate, pageTitle]);

  const setField = (field, value) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    if (errors[field]) setErrors((prev) => { const n = { ...prev }; delete n[field]; return n; });
  };

  const setCompanyMode = (value) => {
    const mode = normalizeCompanyOperatingMode(value);
    setFormData((prev) => ({ ...prev, companyMode: mode, modules: applyCompanyModeBaseModules(prev.modules, mode) }));
  };

  const toggleModule = (key) => {
    setFormData((prev) => ({ ...prev, modules: { ...prev.modules, [key]: !prev.modules[key] } }));
  };

  const validate = () => {
    const e = {};
    if (String(formData.companyName || "").trim().length < 3) e.companyName = "Company name must be at least 3 characters";
    if (!String(formData.postalAddress || "").trim()) e.postalAddress = "Postal address is required";
    if (formData.email && !isValidEmailFormat(formData.email)) e.email = "Enter a valid email address";
    if (formData.phoneNo && formData.phoneNo.replace(/\D/g, "").length < 7) e.phoneNo = "Phone number must have at least 7 digits";
    const year = Number(formData.fiscalStartYear);
    if (!year || year < 2000 || year > 2100) e.fiscalStartYear = "Fiscal year must be between 2000 and 2100";
    if (formData.taxRegime === "VAT Exempt" && !String(formData.taxExemptCode || "").trim()) e.taxExemptCode = "Enter the KRA VAT exemption certificate number";
    if (selectedModulesCount === 0) e.modules = "Select at least one module";
    return e;
  };

  const handleLogoSelect = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) { toast.error("Please choose an image file for the company logo"); return; }
    if (file.size > LOGO_MAX_BYTES) { toast.error("Logo must be under 1 MB. Resize the image and try again."); return; }
    try {
      setField("logo", await readFileAsDataUrl(file));
    } catch {
      toast.error("Failed to read the selected logo file");
    }
  };

  const handleCancel = () => navigate("/system-setup/companies", { state: { tabTitle: "Companies" } });

  const handleReset = () => {
    setFormData(INITIAL_STATE);
    setErrors({});
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const fieldErrors = validate();
    if (Object.keys(fieldErrors).length > 0) {
      setErrors(fieldErrors);
      toast.error(Object.values(fieldErrors)[0]);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      const payload = {
        ...formData,
        companyMode: normalizeCompanyOperatingMode(formData.companyMode),
        modules: applyCompanyModeBaseModules(formData.modules, formData.companyMode),
        fiscalStartYear: Number(formData.fiscalStartYear),
      };
      const response = await dispatch(isEditMode ? updateCompany(id, payload) : createCompany(payload));
      const savedCompany = response?.company || response;

      if (!isEditMode && savedCompany?._id) {
        localStorage.setItem("milik_active_company_id", savedCompany._id);
        await dispatch(getCompany(savedCompany._id));
      }

      toast.success(isEditMode ? "Company updated successfully" : "Company registered successfully");

      if (!isEditMode && savedCompany?._id) {
        navigate("/company-setup", { replace: true, state: { tabTitle: "Company Setup", fromAddCompany: true, createdCompanyId: savedCompany._id } });
        return;
      }
      navigate("/system-setup/companies", { replace: true, state: { tabTitle: "Companies" } });
    } catch (err) {
      const apiErrors = err?.response?.data?.errors;
      if (Array.isArray(apiErrors) && apiErrors.length) {
        const mapped = {};
        apiErrors.forEach(({ field, message }) => { if (field) mapped[field] = message; });
        setErrors(mapped);
      }
      toast.error(getApiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  if (!isSystemAdmin) {
    return (
      <DashboardLayout>
        <div className="flex h-full items-center justify-center p-8">
          <div className="flex max-w-sm items-center gap-3 border border-amber-200 bg-amber-50 px-6 py-5">
            <FaShieldAlt className="shrink-0 text-2xl text-amber-500" />
            <div>
              <div className="text-sm font-black text-amber-800">Access Restricted</div>
              <div className="mt-1 text-xs text-amber-700">Registering and editing companies is restricted to Milik Admin users only.</div>
            </div>
          </div>
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout lockContentScroll>
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-slate-50">
        {loading ? (
          <div className="flex flex-1 items-center justify-center">
            <Spinner size="lg" />
          </div>
        ) : (
          <>
            {/* Scrollable content */}
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              <form id="company-form" onSubmit={handleSubmit} noValidate className="w-full space-y-2.5">

                <Section title="Company Profile">
                  <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
                    <div className="col-span-2">
                      <label className={labelClass} htmlFor="companyName">Company name<Required /></label>
                      <input id="companyName" value={formData.companyName} onChange={(e) => setField("companyName", e.target.value)} className={inputClass(Boolean(errors.companyName))} placeholder="Acme Property Management Ltd" maxLength={120} aria-invalid={Boolean(errors.companyName)} />
                      <FieldError error={errors.companyName} />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="slogan">Slogan</label>
                      <input id="slogan" value={formData.slogan} onChange={(e) => setField("slogan", e.target.value)} className={inputClass()} placeholder="Professional operations." maxLength={120} />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="registrationNo">Registration No.</label>
                      <input id="registrationNo" value={formData.registrationNo} onChange={(e) => setField("registrationNo", e.target.value)} className={inputClass()} placeholder="CPR/2026/001" maxLength={50} />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="taxPIN">Tax PIN (KRA)</label>
                      <input id="taxPIN" value={formData.taxPIN} onChange={(e) => setField("taxPIN", e.target.value)} className={inputClass()} placeholder="A123456789X" maxLength={20} />
                    </div>
                    {formData.taxRegime === "VAT Exempt" && (
                      <div>
                        <label className={labelClass} htmlFor="taxExemptCode">Tax Exempt Code<Required /></label>
                        <input id="taxExemptCode" value={formData.taxExemptCode} onChange={(e) => setField("taxExemptCode", e.target.value)} className={inputClass(Boolean(errors.taxExemptCode))} placeholder="KRA VAT exemption certificate no." maxLength={30} aria-invalid={Boolean(errors.taxExemptCode)} />
                        <FieldError error={errors.taxExemptCode} />
                      </div>
                    )}
                    <div>
                      <label className={labelClass} htmlFor="email">Email</label>
                      <input id="email" type="email" value={formData.email} onChange={(e) => setField("email", e.target.value)} className={inputClass(Boolean(errors.email))} placeholder="info@company.com" aria-invalid={Boolean(errors.email)} />
                      <FieldError error={errors.email} />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="phoneNo">Phone number</label>
                      <input id="phoneNo" type="tel" value={formData.phoneNo} onChange={(e) => setField("phoneNo", e.target.value)} className={inputClass(Boolean(errors.phoneNo))} placeholder="+254 712 345 678" aria-invalid={Boolean(errors.phoneNo)} />
                      <FieldError error={errors.phoneNo} />
                    </div>
                  </div>
                </Section>

                <Section title="Branding & Operating Model">
                  <div className="grid gap-3 md:grid-cols-[auto_1fr]">
                    <div>
                      <p className={labelClass}>Company logo</p>
                      <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleLogoSelect} />
                      <div className="flex items-center gap-3">
                        <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center overflow-hidden border border-slate-200 bg-slate-50">
                          {formData.logo ? <img src={formData.logo} alt="Logo preview" className="h-full w-full object-contain" /> : <FaImage className="text-base text-slate-300" />}
                        </div>
                        <div className="flex flex-col gap-1">
                          <button type="button" onClick={() => fileInputRef.current?.click()} className="h-7 border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50">
                            {formData.logo ? "Change" : "Upload"}
                          </button>
                          {formData.logo && <button type="button" onClick={() => setField("logo", "")} className="text-left text-[11px] text-red-600 hover:underline">Remove</button>}
                        </div>
                        <p className="text-[11px] text-slate-500">PNG or JPG, max 1 MB.<br />Shown on invoices and reports.</p>
                      </div>
                    </div>
                    <div>
                      <AppSelect
                        label="Operating model"
                        value={formData.companyMode}
                        onChange={(v) => v && setCompanyMode(v)}
                        options={COMPANY_MODE_OPTIONS.map(({ key, label }) => ({ value: key, label }))}
                        searchable
                        size="sm"
                      />
                      {formData.companyMode && (
                        <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                          {COMPANY_MODE_OPTIONS.find((o) => o.key === formData.companyMode)?.description}
                        </p>
                      )}
                    </div>
                  </div>
                </Section>

                <Section title="Location & Statutory">
                  <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
                    <div className="col-span-2">
                      <label className={labelClass} htmlFor="postalAddress">Postal address<Required /></label>
                      <input id="postalAddress" value={formData.postalAddress} onChange={(e) => setField("postalAddress", e.target.value)} className={inputClass(Boolean(errors.postalAddress))} placeholder="P.O. Box 12345 – 00100 Nairobi" maxLength={120} aria-invalid={Boolean(errors.postalAddress)} />
                      <FieldError error={errors.postalAddress} />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="country">Country</label>
                      <input id="country" value={formData.country} onChange={(e) => setField("country", e.target.value)} className={inputClass()} placeholder="Kenya" maxLength={60} />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="town">Town / City</label>
                      <input id="town" value={formData.town} onChange={(e) => setField("town", e.target.value)} className={inputClass()} placeholder="Nairobi" maxLength={60} />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="roadStreet">Road / Street</label>
                      <input id="roadStreet" value={formData.roadStreet} onChange={(e) => setField("roadStreet", e.target.value)} className={inputClass()} placeholder="Westlands Road" maxLength={80} />
                    </div>
                    <AppSelect
                      label="Base currency"
                      value={formData.baseCurrency}
                      onChange={(v) => setField("baseCurrency", v ?? "KES")}
                      options={[
                        { value: "KES", label: "KES — Kenyan Shilling" },
                        { value: "UGX", label: "UGX — Ugandan Shilling" },
                        { value: "TZS", label: "TZS — Tanzanian Shilling" },
                        { value: "USD", label: "USD — US Dollar" },
                        { value: "EUR", label: "EUR — Euro" },
                        { value: "GBP", label: "GBP — British Pound" },
                      ]}
                      size="sm"
                    />
                    <AppSelect
                      label="Tax regime"
                      value={formData.taxRegime}
                      onChange={(v) => setField("taxRegime", v ?? "VAT")}
                      options={[
                        { value: "VAT", label: "VAT" },
                        { value: "VAT Exempt", label: "VAT Exempt" },
                        { value: "No Tax", label: "No Tax" },
                      ]}
                      size="sm"
                    />
                  </div>
                  {formData.taxRegime === "VAT Exempt" && (
                    <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
                      Invoices will be classified as VAT-exempt and print the Tax Exempt Code above as proof of exemption.
                    </p>
                  )}
                </Section>

                <Section title="Fiscal Calendar & Billing">
                  <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-3">
                    <AppSelect
                      label="Fiscal start month"
                      required
                      value={formData.fiscalStartMonth}
                      onChange={(v) => setField("fiscalStartMonth", v ?? "January")}
                      options={MONTHS.map((m) => ({ value: m, label: m }))}
                      size="sm"
                    />
                    <AppSelect
                      label="Fiscal start year"
                      required
                      value={formData.fiscalStartYear}
                      onChange={(v) => setField("fiscalStartYear", Number(v ?? CURRENT_YEAR))}
                      options={FISCAL_YEARS.map((y) => ({ value: y, label: String(y) }))}
                      size="sm"
                      error={errors.fiscalStartYear || ""}
                    />
                    <AppSelect
                      label="Billing cycle"
                      required
                      value={formData.operationPeriodType}
                      onChange={(v) => setField("operationPeriodType", v ?? "Monthly")}
                      options={[
                        { value: "Monthly", label: "Monthly" },
                        { value: "Quarterly", label: "Quarterly" },
                        { value: "Semi Annual", label: "Semi Annual" },
                        { value: "Annual", label: "Annual" },
                      ]}
                      size="sm"
                    />
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
                    Default cadence for new leases and client contracts created without one chosen explicitly.
                  </p>
                </Section>

                <Section
                  title="Module Assignment"
                  right={<span className="text-[10px] font-bold text-slate-500">{selectedModulesCount} selected</span>}
                >
                  {errors.modules && <p className="mb-2 text-[11px] font-semibold text-red-600">{errors.modules}</p>}
                  <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-4">
                    {MODULE_OPTIONS.map((module) => {
                      const Icon = module.icon;
                      const enabled = Boolean(formData.modules[module.key]);
                      return (
                        <button
                          key={module.key}
                          type="button"
                          onClick={() => toggleModule(module.key)}
                          title={module.description}
                          className={`flex h-7 items-center gap-1.5 border px-2 text-left transition ${enabled ? "border-[#0B3B2E]/30 bg-[#EDF5F1]" : "border-slate-200 bg-white hover:border-slate-300"}`}
                        >
                          <Icon className={`shrink-0 text-[10px] ${enabled ? "text-[#0B3B2E]" : "text-slate-400"}`} />
                          <span className="min-w-0 flex-1 truncate text-[11px] font-bold text-slate-800">{module.label}</span>
                          <span className={`shrink-0 px-1.5 py-0.5 text-[9px] font-bold ${enabled ? "bg-[#0B3B2E] text-white" : "bg-slate-100 text-slate-500"}`}>
                            {enabled ? "On" : "Off"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </Section>
              </form>
            </div>

            {/* Footer */}
            <div className="flex-shrink-0 border-t border-slate-200 bg-white px-3 py-2">
              <div className="flex items-center justify-between gap-3">
                <p className="text-[11px] text-slate-500">
                  {isEditMode ? "Changes take effect immediately after saving." : "A chart of accounts and workspace will be initialised automatically after registration."}
                </p>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={handleCancel} disabled={saving} className="h-8 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                    Cancel
                  </button>
                  {!isEditMode && (
                    <button type="button" onClick={handleReset} disabled={saving} className="h-8 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                      Reset
                    </button>
                  )}
                  <button type="submit" form="company-form" disabled={saving} className="inline-flex h-8 items-center gap-1.5 bg-[#0B3B2E] px-4 text-xs font-black text-white transition hover:bg-[#0A3127] disabled:cursor-not-allowed disabled:opacity-60">
                    {saving && <Spinner size="sm" />}
                    {saving ? "Saving..." : isEditMode ? "Save changes" : "Register company"}
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </DashboardLayout>
  );
};

export default AddCompanyWizard;

import React, { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { toast } from "react-toastify";
import PropertySaleShell from "./PropertySaleShell";
import FormPage from "../../components/common/FormPage";
import AppSelect from "../../components/common/AppSelect";
import BankDetailsFields from "../../components/common/BankDetailsFields";
import { saleApi } from "../../services/propertySaleApi";
import { adminRequests } from "../../utils/requestMethods";
import { useTerms, TERM_DEFAULTS } from "../../hooks/useTerm";
import useSaleFormOptions from "../../hooks/useSaleFormOptions";
import { Section, Field, SummaryRow, SideNote, PageMessage, inputClass, footerBtn, footerPrimary } from "./saleFormUi";
import { kes, kraPinBad } from "./saleFormHelpers";
import TextArea from "../../components/common/TextArea";

// New / edit sales agent — a full page: identity and tax (KRA PIN, withholding tax), commission terms, where
// commission is paid and the login link. Routes: /sale/agents/new and /sale/agents/:id/edit.
const LIST = "/sale/agents";
const STATUS_OPTIONS = [{ value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }];
const COMM_TYPE_OPTIONS = [{ value: "percentage", label: "Percentage (%)" }, { value: "flat", label: "Flat amount (KES)" }];
const AGENT_TYPE_OPTIONS = [
  { value: "broker", label: "Broker (outside agent)" },
  { value: "employee", label: "Employee (staff on commission)" },
];
const BANK_KEYS = ["bankName", "branchName", "accountName", "accountNumber", "mobileNumber"];
// The stock word keeps its "Sales" prefix ("Sales Agent"); a renamed word stands on its own.
const salesAgentLabel = (agent) => (agent === TERM_DEFAULTS.saleAgent ? `Sales ${agent}` : agent);

const blankAgent = (def) => ({
  fullName: "", phone: "", email: "", idNumber: "", kraPin: "", userId: "",
  commissionRate: def?.rate ?? 3, commissionType: def?.commissionType ?? "percentage", agentType: "broker", status: "active", notes: "",
  whtMode: "default", whtRate: "", whtCertificate: "",
  payeeBank: Object.fromEntries(BANK_KEYS.map((k) => [k, ""])),
});
const agentToForm = (a) => ({
  ...blankAgent(),
  fullName: a.fullName || "", phone: a.phone || "", email: a.email || "", idNumber: a.idNumber || "", kraPin: a.kraPin || "",
  userId: a.userId?._id || a.userId || "",
  commissionRate: a.commissionRate ?? 3, commissionType: a.commissionType || "percentage", agentType: a.agentType || "broker",
  status: a.status || "active", notes: a.notes || "",
  whtMode: a.whtMode || "default", whtRate: a.whtRate ?? "", whtCertificate: a.whtCertificate || "",
  payeeBank: Object.fromEntries(BANK_KEYS.map((k) => [k, a.payeeBank?.[k] || ""])),
});

function AgentForm({ agent, biz, returnTo }) {
  const T = useTerms("saleAgent");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { saleSettings } = useSaleFormOptions(biz);
  const companyWhtRate = saleSettings?.commissionDefaults?.whtRate ?? 5;
  const [form, setForm] = useState(() => (agent ? agentToForm(agent) : blankAgent(saleSettings?.commissionDefaults)));
  const [saving, setSaving] = useState(false);
  const pinBad = kraPinBad(form.kraPin);
  const broker = form.agentType !== "employee";

  // names only (/users/lookup): picking a login doesn't need user-management rights
  const { data: users = [] } = useQuery({
    queryKey: ["user-lookup", biz],
    queryFn: () => adminRequests.get("/users/lookup", { params: { companyId: biz } }).then((r) => r.data?.users || []),
    enabled: !!biz,
    staleTime: 60_000,
  });
  // Every agent's login link, so a login already used by another agent is labelled (the server refuses it either way)
  const { data: linkData } = useQuery({
    queryKey: ["sale-agents-links", biz],
    queryFn: () => saleApi.listAgents({ business: biz, limit: 500 }),
    enabled: !!biz,
    staleTime: 60_000,
  });
  const linkedTo = useMemo(() => {
    const map = new Map();
    for (const a of linkData?.data ?? []) if (a.userId && String(a._id) !== String(agent?._id)) map.set(String(a.userId), a.fullName);
    return map;
  }, [linkData, agent]);
  const userOptions = useMemo(() => (Array.isArray(users) ? users : []).map((u) => {
    const name = `${u.otherNames || ""} ${u.surname || ""}`.trim() || u.email || u._id;
    const other = linkedTo.get(String(u._id));
    return { value: u._id, label: other ? `${name} — already linked to ${other}` : name };
  }), [users, linkedTo]);
  const linkClash = form.userId ? linkedTo.get(String(form.userId)) : null;

  const set = (key) => (e) => setForm((p) => ({ ...p, [key]: e.target.value }));
  const pick = (key, fallback = "") => (v) => setForm((p) => ({ ...p, [key]: v ?? fallback }));
  const setBank = (key, value) => setForm((p) => ({ ...p, payeeBank: { ...p.payeeBank, [key]: value } }));
  const leave = () => navigate(returnTo || LIST, { replace: true });

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!form.fullName.trim()) return toast.warning("Enter the full name");
    if (pinBad) return toast.warning("The KRA PIN should look like A012345678X");
    if (!(Number(form.commissionRate) >= 0)) return toast.warning("Commission rate cannot be negative");
    if (broker && form.whtMode === "custom" && (form.whtRate === "" || Number(form.whtRate) < 0 || Number(form.whtRate) > 30)) {
      return toast.warning("Enter the agent's WHT rate (0 to 30%)");
    }
    if (linkClash) return toast.warning(`That login is already linked to ${linkClash}`);
    setSaving(true);
    try {
      const payload = { ...form, fullName: form.fullName.trim(), kraPin: form.kraPin.trim().toUpperCase(), business: biz, commissionRate: Number(form.commissionRate) };
      if (agent) await saleApi.updateAgent(agent._id, payload);
      else await saleApi.createAgent(payload);
      // A rate change re-prices the agent's open commissions on the server; refresh what shows them
      await Promise.all(["sale-agents", "sale-agents-ref", "sale-agents-links", "sale-agents-perf-list", "sale-commissions"]
        .map((k) => queryClient.invalidateQueries({ queryKey: [k, biz] }))
        .concat(queryClient.invalidateQueries({ queryKey: ["sale-dashboard"] })));
      toast.success(`${T.saleAgent} ${agent ? "updated" : "registered"}`);
      leave();
    } catch (err) {
      toast.error(err?.response?.data?.message || `Failed to save the ${T.saleAgent.toLowerCase()}`);
      setSaving(false);
    }
  };

  const bank = form.payeeBank;
  const payTo = bank.bankName ? `${bank.bankName}${bank.accountNumber ? ` · ${bank.accountNumber}` : ""}` : bank.mobileNumber ? `M-Pesa ${bank.mobileNumber}` : "-";
  const whtText = !broker ? "None (PAYE via payroll)" : form.whtMode === "exempt" ? "Exempt" : form.whtMode === "custom" ? `${form.whtRate || 0}%` : `${companyWhtRate}% (company)`;
  const side = (
    <>
      <Section title="Summary">
        {agent && <SummaryRow label={`${T.saleAgent} no.`} strong>{agent.agentNumber || "-"}</SummaryRow>}
        <SummaryRow label="Name" strong={!agent}>{form.fullName.trim() || "-"}</SummaryRow>
        <SummaryRow label="Commission">{form.commissionType === "percentage" ? `${Number(form.commissionRate) || 0}%` : kes(form.commissionRate)}</SummaryRow>
        <SummaryRow label="Withholding tax">{whtText}</SummaryRow>
        <SummaryRow label="Pay to">{payTo}</SummaryRow>
        <SummaryRow label="Login">{form.userId ? userOptions.find((o) => o.value === form.userId)?.label || "Linked" : "Not linked"}</SummaryRow>
      </Section>
      {agent && <SideNote>Changing the rate, type or withholding tax updates this {T.saleAgent.toLowerCase()}'s open commissions that have nothing paid out yet.</SideNote>}
    </>
  );

  return (
    <FormPage
      formId="sale-agent-form"
      onSubmit={save}
      side={side}
      footerLeft={agent ? `Editing ${agent.agentNumber || ""} · ${agent.fullName || ""}` : `New ${salesAgentLabel(T.saleAgent)}`}
      footer={
        <>
          <button type="button" onClick={leave} disabled={saving} className={footerBtn}>Cancel</button>
          {!agent && <button type="button" onClick={() => setForm(blankAgent(saleSettings?.commissionDefaults))} disabled={saving} className={footerBtn}>Reset</button>}
          <button type="submit" form="sale-agent-form" disabled={saving} className={footerPrimary}>
            {saving ? "Saving…" : agent ? `Update ${T.saleAgent}` : `Save ${T.saleAgent}`}
          </button>
        </>
      }
    >
      <Section title={agent ? `Edit ${T.saleAgent} · ${agent.agentNumber || ""}` : `New ${salesAgentLabel(T.saleAgent)}`}>
        <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
          <Field label="Full name" required className="col-span-2">
            <input autoFocus value={form.fullName} onChange={set("fullName")} className={inputClass} placeholder="As on the ID" />
          </Field>
          <Field label="National ID">
            <input value={form.idNumber} onChange={set("idNumber")} className={inputClass} />
          </Field>
          <Field label="KRA PIN" hint={pinBad ? "Should look like A012345678X" : "Printed on commission statements."}>
            <input value={form.kraPin} onChange={set("kraPin")} maxLength={11} className={`${inputClass} font-mono uppercase placeholder:normal-case ${pinBad ? "!border-amber-400" : ""}`} placeholder="A012345678X, or blank" />
          </Field>
          <Field label="Phone">
            <input type="tel" value={form.phone} onChange={set("phone")} className={inputClass} placeholder="0712 345 678, or -" />
          </Field>
          <Field label="Email">
            <input type="email" value={form.email} onChange={set("email")} className={inputClass} placeholder="name@example.com, or -" />
          </Field>
          <AppSelect label="Status" value={form.status} onChange={pick("status", "active")} options={STATUS_OPTIONS} size="sm" />
          <AppSelect label="Type" value={form.agentType} onChange={pick("agentType", "broker")} options={AGENT_TYPE_OPTIONS} size="sm" />
        </div>
      </Section>

      <Section title="Commission & tax">
        <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
          <AppSelect label="Commission type" value={form.commissionType} onChange={pick("commissionType", "percentage")} options={COMM_TYPE_OPTIONS} size="sm" />
          <Field label={`Rate ${form.commissionType === "percentage" ? "(%)" : "(KES)"}`} hint={form.commissionType === "percentage" ? "Of the sale price; of the deposit on deposit-only projects." : undefined}>
            <input type="number" min="0" step="0.01" value={form.commissionRate} onChange={set("commissionRate")} className={inputClass} />
          </Field>
          {broker ? (
            <>
              <AppSelect
                label="Withholding tax"
                value={form.whtMode}
                onChange={pick("whtMode", "default")}
                options={[
                  { value: "default", label: `Company default (${companyWhtRate}%)` },
                  { value: "exempt", label: "Exempt (certificate)" },
                  { value: "custom", label: "Own rate" },
                ]}
                size="sm"
              />
              {form.whtMode === "custom" && (
                <Field label="WHT rate (%)" required>
                  <input type="number" min="0" max="30" step="0.01" value={form.whtRate} onChange={set("whtRate")} className={inputClass} />
                </Field>
              )}
              {form.whtMode === "exempt" && (
                <Field label="Exemption certificate no.">
                  <input value={form.whtCertificate} onChange={set("whtCertificate")} className={inputClass} placeholder="Optional" />
                </Field>
              )}
            </>
          ) : (
            <p className="col-span-2 self-end pb-1.5 text-[10px] text-slate-500">Employee: no withholding tax here. Commission is taxed through PAYE when paid via payroll.</p>
          )}
        </div>
      </Section>

      <BankDetailsFields values={form.payeeBank} onChange={setBank} title="Where to pay commission" />

      <Section title="Login">
        <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
          <div className="col-span-2">
            <AppSelect label="Link to user account" value={form.userId} onChange={pick("userId")} options={userOptions} size="sm" searchable clearable placeholder="Not linked" />
          </div>
          <p className={`col-span-2 self-end pb-1 text-[10px] ${linkClash ? "font-bold text-red-600" : "text-slate-500"}`}>
            {linkClash
              ? `This login is already linked to ${linkClash}. Unlink it there first.`
              : "Optional. Unless their role sees all sales records, they then see only their own leads, buyers, offers, sales and payments."}
          </p>
        </div>
      </Section>

      <Section title="Notes">
        <TextArea value={form.notes} onChange={set("notes")} placeholder="Anything the team should know" />
      </Section>
    </FormPage>
  );
}

export default function SaleAgentForm() {
  const { id } = useParams();
  const state = useLocation().state || {};
  const biz = useSelector((s) => s.company?.currentCompany?._id);
  const T = useTerms("saleAgent");
  const { settingsPending, ownRecordsOnly } = useSaleFormOptions(biz);
  const { data: agent, isPending, isError } = useQuery({
    queryKey: ["sale-agent-edit", biz, id],
    queryFn: () => saleApi.getAgent(id),
    enabled: !!biz && !!id,
    staleTime: 0,
  });

  let body;
  if (ownRecordsOnly) body = <PageMessage error>Only a sales manager can change {T.saleAgent.toLowerCase()} records.</PageMessage>;
  else if (id && isError) body = <PageMessage error>Couldn't load this record.</PageMessage>;
  else if (settingsPending || (id && (isPending || !agent))) body = <PageMessage>Loading…</PageMessage>;
  else body = <AgentForm key={id || "new"} agent={id ? agent : null} biz={biz} returnTo={state.returnTo} />;
  return <PropertySaleShell>{body}</PropertySaleShell>;
}

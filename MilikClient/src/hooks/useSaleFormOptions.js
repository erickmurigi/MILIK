import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { saleApi } from "../services/propertySaleApi";
import { FALLBACK_PROPERTY_TYPES } from "../utils/saleListingConstants";
export const agentLabel = (a) => (a.agentNumber ? `${a.fullName} (${a.agentNumber})` : a.fullName || "");
export const ownerLabel = (o) => (o.ownerNumber ? `${o.fullName} (${o.ownerNumber})` : o.fullName || "");
export const advocateLabel = (a) => (a.firm ? `${a.fullName} (${a.firm})` : a.fullName || "");

/**
 * Edit forms: the agent / owner / advocate already saved on a record stays in its dropdown (marked "inactive")
 * after that person is deactivated, so opening and saving an old record never drops or blanks them. Inactive
 * people are still never offered as a new choice. `saved` = the populated record (or its id), `label` = one of
 * the label helpers above.
 */
export const keepSavedOption = (options, saved, label) => {
  const id = saved && typeof saved === "object" ? saved._id : saved;
  if (!id || options.some((o) => String(o.value) === String(id))) return options;
  const name = saved && typeof saved === "object" ? label(saved) : "";
  return [{ value: String(id), label: `${name || "Saved record"} · inactive` }, ...options];
};


/**
 * Sale settings plus the choices the listing / unit / project forms and filters need: property types (from Sale
 * Settings, with a built-in fallback) and active agents. One place for the queries and option lists, so every sales
 * page shares the same cache entries ("sale-settings", "sale-agents-ref") and never builds them twice.
 */
// `withOwners`: load the owners list even when Owners are off company-wide (a deposit-only project always needs one).
export default function useSaleFormOptions(biz, { withOwners = false } = {}) {
  const { data: saleSettings, isPending: settingsPending } = useQuery({
    queryKey: ["sale-settings", biz],
    queryFn: () => saleApi.getSettings(),
    enabled: !!biz,
    staleTime: 10 * 60_000,
  });
  const { data: agentsData } = useQuery({
    queryKey: ["sale-agents-ref", biz, "active"],
    queryFn: () => saleApi.listAgents({ business: biz, status: "active", limit: 200 }),
    enabled: !!biz,
    staleTime: 5 * 60_000,
  });
  // Whether this login is a sales agent kept to their own records — hides manager-only controls such as
  // assigning a customer to another agent. Display only: the server enforces it either way.
  const { data: myAgentScope } = useQuery({
    queryKey: ["sale-agent-me", biz],
    queryFn: () => saleApi.getMyAgentScope(),
    enabled: !!biz,
    staleTime: 5 * 60_000,
  });
  const { data: ownersData } = useQuery({
    queryKey: ["sale-owners-ref", biz, "active"],
    queryFn: () => saleApi.listOwners({ business: biz, status: "active", limit: 200 }),
    enabled: !!biz && (withOwners || Boolean(saleSettings?.useOwners)),
    staleTime: 5 * 60_000,
  });
  const { data: advocatesData } = useQuery({
    queryKey: ["sale-advocates-ref", biz, "active"],
    queryFn: () => saleApi.listAdvocates({ business: biz, status: "active", limit: 200 }),
    enabled: !!biz && Boolean(saleSettings?.useAdvocates),
    staleTime: 5 * 60_000,
  });
  // Only loaded once a company has pmsHandoffEnabled — every other company never fetches this.
  const { data: pmsPropertiesData } = useQuery({
    queryKey: ["sale-pms-properties-ref", biz],
    queryFn: () => saleApi.listPmsProperties({ limit: 200 }),
    enabled: !!biz && Boolean(saleSettings?.pmsHandoffEnabled),
    staleTime: 5 * 60_000,
  });

  const propertyTypeOptions = useMemo(() => {
    const active = (saleSettings?.propertyTypes ?? []).filter((t) => t.isActive !== false);
    return active.length
      ? active.map((t) => ({ value: t.name.toLowerCase(), label: t.name }))
      : FALLBACK_PROPERTY_TYPES.map((t) => ({ value: t, label: t }));
  }, [saleSettings]);

  // Extra fields / hidden standard fields per property type, keyed by the type value stored on listings (lowercased name).
  // Inactive types are included so listings that still use them keep their fields.
  const propertyTypeDefs = useMemo(
    () => Object.fromEntries((saleSettings?.propertyTypes ?? []).map((t) => [String(t.name).toLowerCase(), { fields: t.fields || [], hiddenFields: t.hiddenFields || [] }])),
    [saleSettings]
  );

  // Active charge types for the additional-charges editor (ChargesEditor.jsx) on offer/deal forms —
  // empty for any business that hasn't configured any, so that editor renders nothing for them.
  const chargeTypeOptions = useMemo(
    () => (saleSettings?.saleChargeTypes ?? []).filter((c) => c.isActive !== false).map((c) => ({ value: c.code, label: c.name })),
    [saleSettings]
  );

  const agents = useMemo(() => agentsData?.data ?? [], [agentsData]);
  const agentFormOptions = useMemo(() => agents.map((a) => ({ value: a._id, label: agentLabel(a) })), [agents]);
  const agentFilterOptions = useMemo(() => agents.map((a) => ({ value: a._id, label: a.fullName })), [agents]);

  const owners = useMemo(() => ownersData?.data ?? [], [ownersData]);
  const ownerFormOptions = useMemo(() => owners.map((o) => ({ value: o._id, label: ownerLabel(o) })), [owners]);

  const advocates = useMemo(() => advocatesData?.data ?? [], [advocatesData]);
  const advocateFormOptions = useMemo(() => advocates.map((a) => ({ value: a._id, label: advocateLabel(a) })), [advocates]);

  const pmsProperties = useMemo(() => pmsPropertiesData ?? [], [pmsPropertiesData]);
  const pmsPropertyFormOptions = useMemo(() => pmsProperties.map((p) => ({ value: p._id, label: p.propertyName })), [pmsProperties]);

  const ownRecordsOnly = Boolean(myAgentScope?.ownRecordsOnly);
  const myAgent = myAgentScope?.agent || null;

  // `agents`: the active agents themselves (commission rate/type), for forms that show an agent's default terms
  return { saleSettings, settingsPending, propertyTypeOptions, propertyTypeDefs, chargeTypeOptions, agents, agentFormOptions, agentFilterOptions, ownerFormOptions, advocateFormOptions, pmsPropertyFormOptions, ownRecordsOnly, myAgent };
}


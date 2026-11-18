import React, { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useSelector } from "react-redux";
import { useQuery } from "@tanstack/react-query";
import {
  FaBuilding, FaChartLine, FaCheck, FaChevronRight, FaClipboard, FaClock,
  FaExclamationTriangle, FaFileAlt, FaHandshake, FaMoneyBillWave,
  FaTag, FaTimesCircle, FaUserFriends, FaUsers, FaUserTie,
} from "react-icons/fa";
import { saleApi, fmtKES } from "../../services/propertySaleApi";
import PropertySaleShell from "./PropertySaleShell";
import { useTerms } from "../../hooks/useTerm";
import SaleListingAgent from "./SaleListingAgent";
import DashboardCard, { DashboardStatCard } from "../../components/Dashboard/DashboardCard";
import TargetBar from "./TargetBar";
import useSaleFormOptions from "../../hooks/useSaleFormOptions";

const ACC = "#0B3B2E";

const StatCard = DashboardStatCard;
const Card     = DashboardCard;

const dealStatusBadge = (status) => ({
  active:    "border-blue-200 bg-blue-50 text-blue-700",
  closed:    "border-emerald-200 bg-emerald-50 text-emerald-700",
  cancelled: "border-slate-200 bg-slate-50 text-slate-500",
}[status] || "border-slate-200 bg-slate-50 text-slate-500");

const pipelineStagesOf = (T) => [
  { key: "available",      label: "Available",      icon: FaBuilding,    ring: "border-emerald-400", num: "text-emerald-700", bg: "bg-emerald-50",  hover: "hover:bg-emerald-50",  link: "/sale/listings?status=available"      },
  { key: "reserved",       label: "Reserved",       icon: FaClock,       ring: "border-amber-400",   num: "text-amber-600",   bg: "bg-amber-50",    hover: "hover:bg-amber-50",    link: "/sale/listings?status=reserved"       },
  { key: "underContract",  label: "Under Contract", icon: FaTag,         ring: "border-blue-400",    num: "text-blue-600",    bg: "bg-blue-50",     hover: "hover:bg-blue-50",     link: "/sale/deals?status=active"            },
  { key: "closedDeals",    label: `${T.saleDeals} Closed`,   icon: FaHandshake,   ring: "border-indigo-400",  num: "text-indigo-600",  bg: "bg-indigo-50",   hover: "hover:bg-indigo-50",   link: "/sale/deals?status=closed"            },
  { key: "sold",           label: "Sold",           icon: FaCheck,       ring: "border-slate-400",   num: "text-slate-600",   bg: "bg-slate-100",   hover: "hover:bg-slate-100",   link: "/sale/listings?status=sold"           },
];

const quickLinksOf = (T) => [
  { label: T.saleListings,  to: "/sale/listings",       Icon: FaBuilding    },
  { label: T.saleBuyers,         to: "/sale/buyers",         Icon: FaUsers       },
  { label: T.saleAgents,         to: "/sale/agents",         Icon: FaUserTie     },
  { label: T.saleOffers,         to: "/sale/offers",         Icon: FaTag         },
  { label: T.saleDeals,          to: "/sale/deals",          Icon: FaHandshake   },
  { label: "Payments",       to: "/sale/payments",       Icon: FaMoneyBillWave },
  { label: "Commissions",    to: "/sale/commissions",    Icon: FaChartLine   },
  { label: "Reports",        to: "/sale/reports",        Icon: FaFileAlt     },
  { label: `${T.saleLeads} Pipeline`, to: "/sale/crm/leads",      Icon: FaUserFriends },
  { label: "Activity Log",   to: "/sale/crm/activities", Icon: FaClipboard   },
];

const PropertySaleDashboard = () => {
  const T = useTerms("saleListing", "saleListings", "saleBuyer", "saleBuyers", "saleAgent", "saleAgents", "saleOffers", "saleDeal", "saleDeals", "saleLeads");
  const pipelineStages = useMemo(() => pipelineStagesOf(T), [T]);
  const QUICK_LINKS = useMemo(() => quickLinksOf(T), [T]);
  const navigate    = useNavigate();
  const biz         = useSelector((s) => s.company?.currentCompany?._id);

  const { data, isFetching: loading } = useQuery({
    queryKey: ["sale-dashboard", biz],
    queryFn:  () => saleApi.getDashboardStats(),
    placeholderData: (prev) => prev,
    staleTime: 60_000,
    enabled: !!biz,
  });

  const { data: overdueScheduleData } = useQuery({
    queryKey: ["sale-overdue-schedule", biz],
    queryFn:  () => saleApi.getOverdueSchedule({ limit: 5 }),
    staleTime: 5 * 60_000,
    enabled: !!biz,
  });

  const { saleSettings } = useSaleFormOptions(biz);
  const salesTargets = saleSettings?.salesTargets || {};
  const hasSalesTargets = (salesTargets.monthlyRevenue > 0) || (salesTargets.annualRevenue > 0);

  const currentYear = new Date().getFullYear();
  const { data: salesReport } = useQuery({
    queryKey: ["sale-report-sales", biz, currentYear],
    queryFn:  () => saleApi.getSalesReport({ year: currentYear }),
    staleTime: 60_000,
    enabled: !!biz && hasSalesTargets,
  });
  const monthlyActualRevenue = salesReport?.months?.[new Date().getMonth()]?.revenue ?? 0;
  const annualActualRevenue  = salesReport?.totals?.revenue ?? 0;

  const overdueInstallments = overdueScheduleData?.data ?? [];
  const overdueTotal        = overdueScheduleData?.total ?? overdueInstallments.length;

  const s    = data || {};
  const leads = s.leads || {};

  // Pipeline counts
  const pipelineCounts = useMemo(() => ({
    available:     s.listings?.available     ?? 0,
    reserved:      s.listings?.reserved      ?? 0,
    underContract: s.deals?.active           ?? 0,
    closedDeals:   s.deals?.closed           ?? 0,
    sold:          s.listings?.sold          ?? 0,
  }), [s]);

  const recentListings = s.recentListings || [];

  const recentDeals = useMemo(
    () => (s.recentDeals || []).map((deal) => ({
      ...deal,
      pct: deal.agreedPrice > 0 ? Math.min(100, Math.round(((deal.totalPaid || 0) / deal.agreedPrice) * 100)) : 0,
    })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [s.recentDeals]
  );

  const totalCollected   = s.payments?.totalCollected ?? 0;
  const commissionsDue   = (s.commissions?.pending ?? 0) + (s.commissions?.approved ?? 0);
  const activeDealsValue = s.deals?.activeValue ?? 0;
  const closedValue      = s.deals?.closedValue ?? 0;

  return (
    <PropertySaleShell>
      <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5">

        {/* ── KPI stat cards ─────────────────────────────────────────────── */}
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 xl:grid-cols-5">
          <StatCard compact label={`Available ${T.saleListings}`} value={loading ? "…" : (s.listings?.available ?? 0)} icon={FaBuilding}      tone="green"  sub="Ready to sell" />
          <StatCard compact label={`Active ${T.saleDeals}`} value={loading ? "…" : (s.deals?.active ?? 0)}       icon={FaHandshake}     tone="orange" sub={loading ? "" : fmtKES(activeDealsValue)} />
          <StatCard compact label="Total Collected"    value={loading ? "…" : fmtKES(totalCollected)}        icon={FaMoneyBillWave} tone="green"  sub={`${s.payments?.count ?? 0} payments`} />
          <StatCard compact label="Commissions Due"    value={loading ? "…" : fmtKES(commissionsDue)}        icon={FaChartLine}     tone="orange" sub="Pending payout" />
          <StatCard compact label={`Active ${T.saleLeads}`} value={loading ? "…" : (leads.active ?? 0)}            icon={FaUserFriends}   tone="green"  sub={`${leads.total ?? 0} total`} />
        </div>

        {/* ── Pipeline strip ─────────────────────────────────────────────── */}
        <Card title="Sales Pipeline" right={
          <span className="text-[10px] font-bold text-slate-400">
            {closedValue > 0 ? `${fmtKES(closedValue)} closed` : "No closed deals yet"}
          </span>
        }>
          <div className="grid grid-cols-2 sm:grid-cols-5">
            {pipelineStages.map(({ key, label, icon: Icon, ring, num, bg, hover, link }, index) => (
              <button
                key={key}
                type="button"
                onClick={() => navigate(link)}
                className={`group relative flex items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 transition sm:border-b-0 ${index > 0 ? "sm:border-l" : ""} ${hover}`}
              >
                <div className="flex items-center gap-2">
                  <span className={`inline-flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full border-2 ${ring} ${bg}`}>
                    <Icon className={`h-3 w-3 ${num}`} />
                  </span>
                  <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{label}</span>
                </div>
                <span className={`text-xl font-black leading-none tabular-nums ${pipelineCounts[key] ? num : "text-slate-300"}`}>
                  {loading ? "…" : pipelineCounts[key]}
                </span>
                {index < pipelineStages.length - 1 && (
                  <FaChevronRight className="pointer-events-none absolute -right-1.5 top-1/2 z-10 hidden h-3 w-3 -translate-y-1/2 bg-white text-slate-300 sm:block" />
                )}
              </button>
            ))}
          </div>
        </Card>

        {/* ── Sales Target vs Actual (only shown once a target is set in Settings) ───────────── */}
        {hasSalesTargets && (
          <Card title="Sales Target">
            <div className="flex flex-wrap gap-4">
              {salesTargets.monthlyRevenue > 0 && (
                <TargetBar label="Revenue this month vs target" actual={monthlyActualRevenue} target={salesTargets.monthlyRevenue} format={fmtKES} />
              )}
              {salesTargets.annualRevenue > 0 && (
                <TargetBar label={`Revenue ${currentYear} vs target`} actual={annualActualRevenue} target={salesTargets.annualRevenue} format={fmtKES} />
              )}
            </div>
          </Card>
        )}

        {/* ── Main two-column area ────────────────────────────────────────── */}
        <div className="grid grid-cols-1 items-start gap-1.5 xl:grid-cols-[1fr_280px]">

          {/* Left: Recent Deals */}
          <div className="flex flex-col gap-1.5">
            <Card
              title={`Recent ${T.saleDeals}`}
              right={
                <button
                  type="button"
                  onClick={() => navigate("/sale/deals")}
                  className="text-[10px] font-extrabold uppercase tracking-wide text-[#0B3B2E] hover:text-[#FF8C00]"
                >
                  View All →
                </button>
              }
            >
              {/* Mobile cards */}
              <div className="divide-y divide-slate-100 xl:hidden">
                {recentDeals.length ? recentDeals.slice(0, 8).map((deal) => {
                  return (
                    <div key={deal._id} className="flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-slate-50 cursor-pointer" onClick={() => navigate("/sale/deals")}>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-xs">
                          <span className="font-mono font-bold text-[#0B3B2E]">{deal.dealNumber}</span>
                          <span className="font-extrabold text-slate-800 truncate">{deal.listing?.title || deal.listing?.listingNumber || "—"}</span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">{deal.buyer?.fullName || "—"}</div>
                      </div>
                      <div className="flex flex-shrink-0 flex-col items-end gap-1">
                        <span className={`border px-1.5 py-0.5 text-[9px] font-bold uppercase ${dealStatusBadge(deal.status)}`}>
                          {deal.status}
                        </span>
                        <span className="text-xs font-extrabold text-slate-900">{fmtKES(deal.agreedPrice)}</span>
                      </div>
                    </div>
                  );
                }) : (
                  <p className="px-3 py-8 text-center text-xs font-semibold text-slate-400">No deals yet.</p>
                )}
              </div>
              {/* Desktop table */}
              <div className="hidden overflow-x-auto xl:block">
                <table className="w-full min-w-[640px] text-xs">
                  <thead className="sticky top-0 z-10">
                    <tr className="bg-[#0B3B2E]">
                      <th className="px-3 py-2 text-left text-[10px] font-black uppercase tracking-widest text-white">{T.saleDeal} No.</th>
                      <th className="px-3 py-2 text-left text-[10px] font-black uppercase tracking-widest text-white">Property</th>
                      <th className="px-3 py-2 text-left text-[10px] font-black uppercase tracking-widest text-white">{T.saleBuyer}</th>
                      <th className="px-3 py-2 text-left text-[10px] font-black uppercase tracking-widest text-white">{T.saleAgent}</th>
                      <th className="px-3 py-2 text-left text-[10px] font-black uppercase tracking-widest text-white">Status</th>
                      <th className="px-3 py-2 text-right text-[10px] font-black uppercase tracking-widest text-white">Agreed Price</th>
                      <th className="px-3 py-2 text-right text-[10px] font-black uppercase tracking-widest text-white">Collected %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentDeals.length ? recentDeals.map((deal) => {
                      const { pct } = deal;
                      return (
                        <tr
                          key={deal._id}
                          className="border-b border-slate-100 hover:bg-slate-50 cursor-pointer"
                          onClick={() => navigate("/sale/deals")}
                        >
                          <td className="px-3 py-2 font-mono font-bold text-[#0B3B2E]">{deal.dealNumber}</td>
                          <td className="max-w-[160px] truncate px-3 py-2 font-semibold text-slate-800">
                            {deal.listing?.title || deal.listing?.listingNumber || "—"}
                          </td>
                          <td className="px-3 py-2 text-slate-600">{deal.buyer?.fullName || "—"}</td>
                          <td className="px-3 py-2 text-slate-600">{deal.agent?.fullName || "—"}</td>
                          <td className="px-3 py-2">
                            <span className={`border px-1.5 py-0.5 text-[9px] font-bold uppercase ${dealStatusBadge(deal.status)}`}>
                              {deal.status}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right font-bold text-slate-900">{fmtKES(deal.agreedPrice)}</td>
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-1.5">
                              <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-100">
                                <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
                              </div>
                              <span className="text-[10px] font-bold text-slate-500">{pct}%</span>
                            </div>
                          </td>
                        </tr>
                      );
                    }) : (
                      <tr>
                        <td colSpan={7} className="px-3 py-10 text-center text-xs font-semibold text-slate-400">
                          No deals recorded yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Card>

            {/* Recent Listings */}
            {recentListings.length > 0 && (
              <Card
                title={`New ${T.saleListings}`}
                right={
                  <button
                    type="button"
                    onClick={() => navigate("/sale/listings")}
                    className="text-[10px] font-extrabold uppercase tracking-wide text-[#0B3B2E] hover:text-[#FF8C00]"
                  >
                    View All →
                  </button>
                }
              >
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[560px] text-xs">
                    <thead className="sticky top-0 z-10">
                      <tr className="bg-slate-800">
                        <th className="px-3 py-2 text-left text-[10px] font-black uppercase tracking-widest text-white">No.</th>
                        <th className="px-3 py-2 text-left text-[10px] font-black uppercase tracking-widest text-white">Title</th>
                        <th className="px-3 py-2 text-left text-[10px] font-black uppercase tracking-widest text-white">Type</th>
                        <th className="px-3 py-2 text-left text-[10px] font-black uppercase tracking-widest text-white">{T.saleAgent}</th>
                        <th className="px-3 py-2 text-right text-[10px] font-black uppercase tracking-widest text-white">Asking Price</th>
                        <th className="px-3 py-2 text-left text-[10px] font-black uppercase tracking-widest text-white">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentListings.slice(0, 6).map((listing) => (
                        <tr
                          key={listing._id}
                          className="border-b border-slate-100 hover:bg-slate-50 cursor-pointer"
                          onClick={() => navigate("/sale/listings")}
                        >
                          <td className="px-3 py-2 font-mono font-bold text-slate-600">{listing.listingNumber}</td>
                          <td className="max-w-[180px] truncate px-3 py-2 font-semibold text-slate-800">{listing.title}</td>
                          <td className="px-3 py-2 capitalize text-slate-500">{listing.propertyType}</td>
                          <td className="px-3 py-2 text-slate-600"><SaleListingAgent row={listing} /></td>
                          <td className="px-3 py-2 text-right font-bold text-slate-900">{fmtKES(listing.askingPrice)}</td>
                          <td className="px-3 py-2">
                            <span className={`border px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                              listing.status === "available"      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                              : listing.status === "reserved"    ? "border-amber-200 bg-amber-50 text-amber-700"
                              : listing.status === "under_contract" ? "border-blue-200 bg-blue-50 text-blue-700"
                              : listing.status === "sold"        ? "border-slate-600 bg-slate-800 text-white"
                              : "border-slate-200 bg-slate-50 text-slate-500"
                            }`}>
                              {(listing.status || "").replace(/_/g, " ")}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}
          </div>

          {/* Right sidebar */}
          <div className="flex flex-col gap-1.5">

            {/* Overdue Schedule Alert */}
            {overdueTotal > 0 && (
              <Card title={
                <span className="flex items-center gap-1.5 text-rose-700">
                  <FaExclamationTriangle size={11} />
                  {overdueTotal} Overdue Installment{overdueTotal !== 1 ? "s" : ""}
                </span>
              } right={
                <button type="button" onClick={() => navigate("/sale/deals")} className="text-[10px] font-extrabold uppercase tracking-wide text-rose-700 hover:text-rose-900">
                  View {T.saleDeals} →
                </button>
              }>
                <div className="divide-y divide-slate-100">
                  {overdueInstallments.slice(0, 3).map((item) => (
                    <div key={item._id} className="px-3 py-1.5 text-[11px] text-rose-700">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-black">{item.deal?.dealNumber || "—"}</span>
                        <span className="font-extrabold tabular-nums">{fmtKES(item.expectedAmount)}</span>
                      </div>
                      <div className="text-rose-500">
                        Due: {item.dueDate ? new Date(item.dueDate).toLocaleDateString("en-KE", { day: "2-digit", month: "short", year: "numeric" }) : "—"}
                      </div>
                    </div>
                  ))}
                  {overdueTotal > 3 && (
                    <div className="px-3 py-1.5 text-[10px] font-semibold text-rose-500">…and {overdueTotal - 3} more</div>
                  )}
                </div>
              </Card>
            )}

            {/* Portfolio Summary */}
            <Card title="Portfolio Summary">
              <div className="divide-y divide-slate-100">
                {[
                  { label: `Total ${T.saleListings}`,     value: s.listings?.total ?? 0,      note: "all statuses" },
                  { label: "Available",           value: s.listings?.available ?? 0,  note: "ready to sell",         bold: true },
                  { label: "Under Negotiation",   value: (s.listings?.reserved ?? 0) + (s.deals?.active ?? 0), note: "offers + active deals", warn: ((s.listings?.reserved ?? 0) + (s.deals?.active ?? 0)) > 0 },
                  { label: `Closed ${T.saleDeals} Value`, value: fmtKES(closedValue),         note: "total revenue closed",  money: true },
                  { label: "Outstanding Balance", value: fmtKES((activeDealsValue || 0) - (totalCollected || 0)), note: "still to collect", warn: activeDealsValue > totalCollected },
                ].map(({ label, value, note, bold, warn, money }) => (
                  <div key={label} title={note} className="flex items-center justify-between gap-2 px-3 py-2.5">
                    <p className="text-xs font-semibold text-slate-600">{label}</p>
                    <span className={`text-right font-extrabold tabular-nums text-xs ${
                      bold ? "text-emerald-700" :
                      warn ? "text-orange-600" :
                      money ? "text-[#0B3B2E]" :
                      "text-slate-900"
                    }`}>
                      {loading ? "…" : value}
                    </span>
                  </div>
                ))}
              </div>
            </Card>

            {/* Leads Funnel */}
            <Card title={`CRM ${T.saleLeads} Funnel`} right={
              <button
                type="button"
                onClick={() => navigate("/sale/crm/leads")}
                className="text-[10px] font-extrabold uppercase tracking-wide text-[#0B3B2E] hover:text-[#FF8C00]"
              >
                View All →
              </button>
            }>
              <div className="divide-y divide-slate-100">
                {[
                  { label: "New",           count: leads.new           ?? 0 },
                  { label: "Contacted",     count: leads.contacted     ?? 0 },
                  { label: "Qualified",     count: leads.qualified     ?? 0 },
                  { label: "Site Visited",  count: leads.siteVisited   ?? 0 },
                  { label: "Negotiating",   count: leads.negotiating   ?? 0 },
                  { label: "Converted",     count: leads.converted     ?? 0, bold: true },
                ].map(({ label, count, bold }) => (
                  <div key={label} className="flex items-center justify-between gap-2 px-3 py-1.5">
                    <p className={`text-xs ${bold ? "font-extrabold text-emerald-700" : "font-semibold text-slate-700"}`}>{label}</p>
                    <span className={`tabular-nums font-extrabold ${bold ? "text-emerald-700" : count > 0 ? "text-slate-900" : "text-slate-300"}`}>
                      {loading ? "…" : count}
                    </span>
                  </div>
                ))}
                {leads.overdue > 0 && (
                  <div className="flex items-center justify-between gap-2 bg-rose-50 px-3 py-1.5">
                    <p className="text-xs font-extrabold text-rose-600">Overdue Follow-ups</p>
                    <span className="font-extrabold tabular-nums text-rose-600">{leads.overdue}</span>
                  </div>
                )}
              </div>
            </Card>

            {/* Quick Access */}
            <Card title="Quick Access">
              <div className="grid grid-cols-2 gap-px bg-slate-100">
                {QUICK_LINKS.map(({ label, to, Icon }) => (
                  <button
                    key={to}
                    type="button"
                    onClick={() => navigate(to)}
                    className="flex items-center gap-2 bg-white px-3 py-2.5 text-left hover:bg-[#F1F6F3]"
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center bg-[#0B3B2E]/10 text-xs text-[#0B3B2E]">
                      <Icon />
                    </span>
                    <span className="text-xs font-bold leading-tight text-slate-800">{label}</span>
                  </button>
                ))}
              </div>
            </Card>

          </div>
        </div>
      </div>
    </PropertySaleShell>
  );
};

export default PropertySaleDashboard;

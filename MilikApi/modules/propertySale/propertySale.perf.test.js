// Property Sales speed check on a large seeded company (in-memory database only). Opt-in, slow:
//   PERF=1 npx vitest run modules/propertySale/propertySale.perf.test.js
// Times every main endpoint and counts its database queries; writes the table to PERF_OUT (or prints it).
import { it } from "vitest";
import fs from "node:fs";
import mongoose from "mongoose";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestUser, createTestChartOfAccounts } from "../../test/factories.js";
import SaleProject from "./models/SaleProject.js";
import SaleListing from "./models/SaleListing.js";
import SaleBuyer from "./models/SaleBuyer.js";
import SaleAgent from "./models/SaleAgent.js";
import SaleDeal from "./models/SaleDeal.js";
import SalePayment from "./models/SalePayment.js";
import SalePaymentSchedule from "./models/SalePaymentSchedule.js";
import SaleCommission from "./models/SaleCommission.js";
import SaleOffer from "./models/SaleOffer.js";
import { listDeals, getDeal } from "./controllers/dealsController.js";
import { listListings } from "./controllers/listingsController.js";
import { listPayments } from "./controllers/paymentsController.js";
import { listAllSchedule, getOverdueSchedule, getScheduleSummary } from "./controllers/scheduleController.js";
import { listCommissions } from "./controllers/commissionsController.js";
import { listOffers } from "./controllers/offersController.js";
import { getDashboardStats, getSalesOverview, getSalesReport, getCashFlowForecast, getConversionFunnel, getMonthlyDetail, getAgentsPerformance } from "./controllers/reportsController.js";
import { getReceivables, getOverdueInstallments, getSalesRegister } from "./controllers/collectionsReportsController.js";
import { listBuyers } from "./controllers/buyersController.js";
import { listAgents } from "./controllers/agentsController.js";
import { listProjects, listProjectUnits } from "./controllers/projectsController.js";

const N = { projects: 20, listings: 3000, deals: 2400, paymentsPerDeal: 10, offers: 1000, agents: 40 };

it.skipIf(!process.env.PERF)("property sales endpoints at scale", async () => {
  const company = await createTestCompany({ modules: { propertySale: true, accounts: true } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  const day = (n) => new Date(Date.now() + n * 86_400_000);

  const projects = await SaleProject.insertMany(Array.from({ length: N.projects }, (_, i) => ({ business, projectNumber: `P-${i}`, name: `Project ${i}` })));
  const agents = await SaleAgent.insertMany(Array.from({ length: N.agents }, (_, i) => ({ business, agentNumber: `A-${i}`, fullName: `Agent ${i}` })));
  const listings = await SaleListing.insertMany(Array.from({ length: N.listings }, (_, i) => ({
    business, listingNumber: `L-${i}`, title: `Unit ${i}`, unitNumber: String(i), askingPrice: 2_000_000 + i,
    project: i % 5 === 0 ? null : projects[i % N.projects]._id, status: i < N.deals ? "under_contract" : "available",
  })), { ordered: false });
  const buyers = await SaleBuyer.insertMany(Array.from({ length: N.deals }, (_, i) => ({ business, buyerNumber: `B-${i}`, fullName: `Buyer ${i}`, phone: `07${String(i).padStart(8, "0")}` })), { ordered: false });
  const deals = await SaleDeal.insertMany(Array.from({ length: N.deals }, (_, i) => ({
    business, dealNumber: `D-${i}`, listing: listings[i]._id, buyer: buyers[i]._id, agent: agents[i % N.agents]._id,
    agreedPrice: 2_000_000, status: i % 10 === 0 ? "closed" : "active", dealDate: day(-(i % 365)),
  })), { ordered: false });
  const payments = [];
  const schedule = [];
  deals.forEach((d, i) => {
    for (let k = 0; k < N.paymentsPerDeal; k += 1) {
      payments.push({ business, paymentNumber: `PAY-${i}-${k}`, deal: d._id, buyer: d.buyer, paymentType: k === 0 ? "deposit" : "installment", amount: 100_000, status: "paid", paymentDate: day(-(i % 365) + k * 30) });
      schedule.push({ business, deal: d._id, installmentNumber: k + 1, dueDate: day(-(i % 365) + k * 30), expectedAmount: 200_000, amountPaid: k < 5 ? 200_000 : 0, status: k < 5 ? "paid" : (k * 30 - (i % 365)) < 0 ? "overdue" : "upcoming" });
    }
  });
  for (let i = 0; i < payments.length; i += 5000) await SalePayment.insertMany(payments.slice(i, i + 5000), { ordered: false });
  for (let i = 0; i < schedule.length; i += 5000) await SalePaymentSchedule.insertMany(schedule.slice(i, i + 5000), { ordered: false });
  await SaleCommission.insertMany(deals.map((d, i) => ({
    business, commissionNumber: `C-${i}`, deal: d._id, agent: d.agent, listing: d.listing, buyer: d.buyer,
    saleAmount: 2_000_000, commissionBase: 2_000_000, commissionRate: 2, commissionType: "percentage", commissionAmount: 40_000,
    status: ["pending", "approved", "paid"][i % 3],
  })), { ordered: false });
  await SaleOffer.insertMany(Array.from({ length: N.offers }, (_, i) => ({
    business, offerNumber: `O-${i}`, listing: listings[N.deals + (i % 500)]._id, buyer: buyers[i]._id, agent: agents[i % N.agents]._id,
    offerAmount: 1_900_000, status: ["pending", "negotiating", "rejected", "accepted"][i % 4],
  })), { ordered: false });

  let queries = 0;
  mongoose.set("debug", () => { queries += 1; });
  const rows = [];
  const time = async (name, fn, args = {}) => {
    const runs = [];
    let q = 0;
    for (let r = 0; r < 3; r += 1) {
      queries = 0;
      const t = process.hrtime.bigint();
      try {
        await callController(fn, { user, ...args });
      } catch (err) {
        rows.push({ name, error: err.message });
        return;
      }
      runs.push(Number(process.hrtime.bigint() - t) / 1e6);
      q = queries;
    }
    rows.push({ name, ms: Math.round(Math.min(...runs)), queries: q });
  };

  const thisYear = String(new Date().getFullYear());
  await time("deals list", listDeals, { query: {} });
  await time("deals list page 40", listDeals, { query: { page: "40" } });
  await time("deals search", listDeals, { query: { search: "Buyer 12" } });
  await time("deals active + date range", listDeals, { query: { status: "active", dateFrom: `${thisYear}-01-01`, dateTo: `${thisYear}-12-31` } });
  await time("deal detail", getDeal, { params: { id: String(deals[5]._id) } });
  await time("listings list", listListings, { query: {} });
  await time("listings status", listListings, { query: { status: "available" } });
  await time("listings standalone", listListings, { query: { project: "none" } });
  await time("payments list", listPayments, { query: {} });
  await time("payments paid + month", listPayments, { query: { status: "paid", dateFrom: `${thisYear}-01-01`, dateTo: `${thisYear}-01-31` } });
  await time("payments page 100", listPayments, { query: { page: "100" } });
  await time("schedule list", listAllSchedule, { query: {} });
  await time("schedule overdue", listAllSchedule, { query: { status: "overdue" } });
  await time("schedule still owed", listAllSchedule, { query: { status: "upcoming,overdue" } });
  await time("schedule summary", getScheduleSummary, { query: {} });
  await time("overdue (dashboard)", getOverdueSchedule, { query: { limit: "4" } });
  await time("commissions list", listCommissions, { query: {} });
  await time("commissions payable", listCommissions, { query: { status: "pending,approved" } });
  await time("offers list", listOffers, { query: {} });
  await time("offers open", listOffers, { query: { status: "pending,negotiating" } });
  await time("buyers list", listBuyers, { query: {} });
  await time("agents list", listAgents, { query: {} });
  await time("projects list", listProjects, { query: {} });
  await time("project units", listProjectUnits, { params: { id: String(projects[1]._id) }, query: {} });
  await time("dashboard overview", getSalesOverview, { query: {} });
  await time("dashboard stats", getDashboardStats, { query: {} });
  await time("sales report", getSalesReport, { query: { year: thisYear } });
  await time("monthly detail", getMonthlyDetail, { params: { year: thisYear, month: "1" }, query: { year: thisYear, month: "1" } });
  await time("cash flow forecast", getCashFlowForecast, { query: {} });
  await time("conversion funnel", getConversionFunnel, { query: {} });
  await time("agents performance", getAgentsPerformance, { query: {} });
  await time("receivables", getReceivables, { query: {} });
  await time("overdue instalments report", getOverdueInstallments, { query: {} });
  await time("sales register", getSalesRegister, { query: {} });
  mongoose.set("debug", false);

  const table = rows.map((r) => (r.error ? `${r.name.padEnd(30)} ERROR ${r.error}` : `${r.name.padEnd(30)} ${String(r.ms).padStart(6)} ms  ${String(r.queries).padStart(4)} queries`)).join("\n");
  if (process.env.PERF_OUT) fs.writeFileSync(process.env.PERF_OUT, table);
  else console.log(table);
}, 1_800_000);

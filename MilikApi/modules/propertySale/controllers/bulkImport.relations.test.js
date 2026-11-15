// Owners / agents / projects / leads imports, and project units through the listings import —
// in the order a company migrating to Milik would run them.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import SaleListing from "../models/SaleListing.js";
import SaleProject from "../models/SaleProject.js";
import SaleLead from "../models/SaleLead.js";
import SaleAgent from "../models/SaleAgent.js";
import SaleOwner from "../models/SaleOwner.js";
import {
  bulkImportAgents, bulkImportLeads, bulkImportListings, bulkImportOwners, bulkImportProjects,
} from "./bulkImportController.js";

const setup = async () => {
  const company = await createTestCompany();
  const user = await createTestUser({ company });
  const run = async (fn, body) => (await callController(fn, { user, body })).payload;
  return { company, run };
};

describe("property sales imports with linked records", () => {
  it("imports owners and agents, skipping duplicates by ID / phone / email", async () => {
    const { company, run } = await setup();
    const owners = await run(bulkImportOwners, [
      { fullName: "Grace Njeri", idNumber: "111", phone: "711000111", bankName: "KCB", accountNumber: "123", mobileNumber: "+254 711 000 111" },
      { fullName: "Grace N. (again)", idNumber: "111" },
      { fullName: "" },
      { fullName: "Peter Otieno", status: "retired" },
      { fullName: "Bad Phone", phone: "12345" },
    ]);
    expect(owners.successful).toHaveLength(1);
    expect(owners.successful[0].ownerNumber).toMatch(/^OWN-/);
    expect(owners.failed.map((f) => f.error)).toEqual([
      "Duplicate of row 1 in this file",
      "Full Name is required",
      "Invalid Status: retired (active or inactive)",
      "Phone: Enter one valid mobile number, e.g. 0712 345 678, or - for none",
    ]);
    const saved = await SaleOwner.findOne({ business: company._id }).lean();
    // Excel dropped the leading 0 and the payout number was typed with +254: both stored as 07…
    expect(saved.phone).toBe("0711000111");
    expect(saved.payeeBank).toMatchObject({ bankName: "KCB", accountNumber: "123", mobileNumber: "0711000111" });

    // a second import of the same person is recognised as already existing
    const again = await run(bulkImportOwners, [{ fullName: "Grace Njeri", phone: "254711000111" }]); // same number, other format
    expect(again.successful).toHaveLength(0);
    expect(again.failed[0].error).toMatch(/already exists as OWN-/);

    const agents = await run(bulkImportAgents, [
      { fullName: "Jane Wanjiru", phone: "0722000001", commissionRate: "3", commissionType: "percentage" },
      { fullName: "Brian Mutua", commissionType: "flat", commissionRate: "50,000" },
      { fullName: "Over Rate", commissionRate: "150" },
    ]);
    expect(agents.successful).toHaveLength(2);
    expect(agents.failed[0].error).toBe("Commission Rate cannot be more than 100%");
    const brian = await SaleAgent.findOne({ business: company._id, fullName: "Brian Mutua" }).lean();
    expect(brian).toMatchObject({ commissionType: "flat", commissionRate: 50000 });
  });

  it("links projects to owners and agents by name or number, rejecting unknown, ambiguous and inactive ones", async () => {
    const { company, run } = await setup();
    await run(bulkImportOwners, [{ fullName: "Grace Njeri", phone: "0711000001" }]);
    const agents = await run(bulkImportAgents, [
      { fullName: "Jane Wanjiru", phone: "0722000002" },
      { fullName: "Sam Kip", phone: "0722000003" },
      { fullName: "Sam Kip", phone: "0722000004" }, // same name, different person
      { fullName: "Old Agent", phone: "0722000005", status: "inactive" },
    ]);
    const janeNumber = agents.successful.find((a) => a.fullName === "Jane Wanjiru").agentNumber;

    const res = await run(bulkImportProjects, [
      { name: "Kitengela Phase 2", owner: "grace njeri", agent: janeNumber, location: "Acacia", town: "Kitengela", targetUnits: "120", launchDate: "01/12/2026" },
      { name: "kitengela phase 2" },
      { name: "Ruiru Gardens", agent: "Sam Kip" },
      { name: "Thika Heights", agent: "Old Agent" },
      { name: "Nowhere", owner: "Nobody" },
      { name: "Bad Target", targetUnits: "-3" },
    ]);
    expect(res.successful.map((p) => p.name)).toEqual(["Kitengela Phase 2"]);
    const errors = res.failed.map((f) => f.error);
    expect(errors[0]).toBe("Duplicate of row 1 in this file");
    expect(errors[1]).toMatch(/matches 2 records - use the agent number/);
    expect(errors[2]).toMatch(/Agent "Old Agent" not found or inactive/);
    expect(errors[3]).toMatch(/Owner "Nobody" not found/);
    expect(errors[4]).toMatch(/Target Units must be a number/);

    const project = await SaleProject.findOne({ business: company._id }).populate("owner assignedAgent").lean();
    expect(project.owner.fullName).toBe("Grace Njeri");
    expect(project.assignedAgent.fullName).toBe("Jane Wanjiru");
    expect(project.targetUnits).toBe(120);
    expect(project.launchDate.toISOString().slice(0, 10)).toBe("2026-12-01");
  });

  it("imports units into a project: default title, project location, unique unit numbers, archived projects refused", async () => {
    const { company, run } = await setup();
    await run(bulkImportAgents, [{ fullName: "Jane Wanjiru", phone: "0722000002" }]);
    const projects = await run(bulkImportProjects, [
      { name: "Kitengela Phase 2", location: "Acacia", town: "Kitengela", county: "Kajiado" },
      { name: "Closed Estate", status: "archived" },
    ]);
    const prjNumber = projects.successful[0].projectNumber;

    const first = await run(bulkImportListings, [
      { project: "Kitengela Phase 2", unitNumber: "A1", block: "Block A", agent: "Jane Wanjiru", askingPrice: 850000 },
      { project: prjNumber, unitNumber: "A2", askingPrice: 850000, title: "Corner plot A2" },
      { project: "Kitengela Phase 2", unitNumber: "a1", askingPrice: 1 },
      { project: "Kitengela Phase 2", askingPrice: 1 },
      { project: "Closed Estate", unitNumber: "1", askingPrice: 1 },
      { unitNumber: "Z9", title: "Loose", askingPrice: 1 },
      { title: "Standalone plot", askingPrice: 500000, location: "Ruiru" },
    ]);
    expect(first.successful).toHaveLength(3);
    expect(first.failed.map((f) => f.error)).toEqual([
      "Duplicate of row 1 in this file",
      "Unit Number is required for a unit inside a project",
      'Project "Closed Estate" is archived - restore it before adding units',
      "Unit Number / Block / Floor need a Project - leave them blank for a standalone listing",
    ]);

    const a1 = await SaleListing.findOne({ business: company._id, unitNumber: "A1" }).populate("assignedAgent").lean();
    expect(a1).toMatchObject({ title: "Kitengela Phase 2 – A1", block: "Block A", location: "Acacia", town: "Kitengela", county: "Kajiado" });
    expect(a1.assignedAgent.fullName).toBe("Jane Wanjiru");
    const a2 = await SaleListing.findOne({ business: company._id, unitNumber: "A2" }).lean();
    expect(a2.title).toBe("Corner plot A2");
    const standalone = await SaleListing.findOne({ business: company._id, title: "Standalone plot" }).lean();
    expect(standalone).toMatchObject({ project: null, unitNumber: "", location: "Ruiru" });

    // re-running the file skips the units already in the project
    const rerun = await run(bulkImportListings, [{ project: "Kitengela Phase 2", unitNumber: "A1", askingPrice: 1 }]);
    expect(rerun.successful).toHaveLength(0);
    expect(rerun.failed[0].error).toMatch(/already exists as LST-/);
  });

  it("imports leads: needs a way to reach them, refuses converted, validates sources and budgets", async () => {
    const { company, run } = await setup();
    await run(bulkImportAgents, [{ fullName: "Jane Wanjiru", phone: "0722000002" }]);
    const res = await run(bulkImportLeads, [
      { fullName: "Samuel Kiptoo", phone: "0700111222", source: "Referral", status: "Contacted", agent: "Jane Wanjiru", budgetMin: "800,000", budgetMax: "1200000", nextFollowUpDate: "2026-12-05" },
      { fullName: "Aisha Mohamed", email: "AISHA@email.com" },
      { fullName: "No Contact" },
      { fullName: "Already Bought", phone: "0700999999", status: "converted" },
      { fullName: "Weird Source", phone: "0700888888", source: "billboard" },
      { fullName: "Upside Down", phone: "0700777777", budgetMin: "5", budgetMax: "1" },
      { fullName: "Samuel again", phone: "700111222" }, // Excel dropped the 0 - still recognised as Samuel
      { fullName: "Diaspora Buyer", phone: "+44 7700 900123" },
    ]);
    expect(res.successful).toHaveLength(3);
    expect(res.failed.map((f) => f.error)).toEqual([
      "Phone or Email is required to follow up a lead",
      "Status cannot be converted - import the person as a buyer instead",
      "Invalid Source: billboard (add it in Sale Settings first)",
      "Budget Min cannot be more than Budget Max",
      "Duplicate of row 1 in this file",
    ]);
    const samuel = await SaleLead.findOne({ business: company._id, fullName: "Samuel Kiptoo" }).populate("assignedAgent").lean();
    expect(samuel).toMatchObject({ source: "referral", status: "contacted", budgetMin: 800000, budgetMax: 1200000 });
    expect(samuel.leadNumber).toMatch(/^LDR-/);
    expect(samuel.assignedAgent.fullName).toBe("Jane Wanjiru");
    const aisha = await SaleLead.findOne({ business: company._id, fullName: "Aisha Mohamed" }).lean();
    expect(aisha).toMatchObject({ email: "aisha@email.com", status: "new", source: "walk_in" });
    const diaspora = await SaleLead.findOne({ business: company._id, fullName: "Diaspora Buyer" }).lean();
    expect(diaspora.phone).toBe("+447700900123");
  });
});

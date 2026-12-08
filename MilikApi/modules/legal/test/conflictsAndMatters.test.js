// Milik Legal step 2: name matching, the conflict check and opening / editing matters.
import { describe, it, expect } from "vitest";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import Client from "../../clients/models/Client.js";
import LegalConflictCheck from "../models/LegalConflictCheck.js";
import LegalMatter from "../models/LegalMatter.js";
import { compareNames, nameKey, POSSIBLE_MATCH, STRONG_MATCH } from "../services/nameMatch.js";
import { overrideConflictCheck, runConflictCheck } from "../services/conflictService.js";
import { closeMatter, listMatters, openMatter, reopenMatter, updateMatter } from "../services/legalMatterService.js";
import { updateLegalSettings } from "../services/legalSettingsService.js";

let seq = 0;
const setup = async () => {
  const company = await createTestCompany({ modules: { legal: true, clients: true } });
  const business = company._id;
  const advocate = await createTestUser({ company });
  const client = (name, extra = {}) => {
    seq += 1;
    return Client.create({ business, name, clientCode: `CLT-L${String(seq).padStart(4, "0")}`, ...extra });
  };
  return { company, business, advocate, client };
};

const baseMatter = (client, advocate, check, extra = {}) => ({
  client: client._id,
  title: "Recovery of KES 2.4M",
  practiceArea: "LIT",
  matterType: "civil-suit",
  responsibleAdvocate: advocate.id,
  conflictCheck: check._id,
  ...extra,
});

describe("name matching", () => {
  it("ignores word order, titles and company suffixes", () => {
    expect(compareNames("Kamau John Mwangi", "John Mwangi Kamau")).toBe(1);
    expect(compareNames("Dr. John Kamau", "john kamau")).toBe(1);
    expect(compareNames("Safaricom PLC", "Safaricom Limited")).toBe(1);
    expect(nameKey("Kamau, John")).toBe(nameKey("JOHN KAMAU"));
  });

  it("forgives a typo in a longer word and treats an initial as a lead", () => {
    expect(compareNames("John Kamua", "John Kamau")).toBeGreaterThanOrEqual(STRONG_MATCH - 0.1);
    expect(compareNames("Wanjiru Njoroge", "Wanjiru Njoroge Kariuki")).toBeGreaterThanOrEqual(POSSIBLE_MATCH);
  });

  it("does not match people who only share one name", () => {
    expect(compareNames("John Otieno", "John Kamau")).toBe(0);
    expect(compareNames("Mary Wanjiku", "Peter Wanjiku")).toBe(0);
  });
});

describe("conflict check", () => {
  it("acting against an existing client is a conflict; acting for them again is not", async () => {
    const { business, client } = await setup();
    await client("Acme Holdings Limited");

    const against = await runConflictCheck({ business, terms: [{ name: "ACME HOLDINGS LTD", side: "opposing" }] });
    expect(against.status).toBe("conflict");
    expect(against.cleared).toBe(false);
    expect(against.hits[0]).toMatchObject({ kind: "conflict", source: "client" });

    const forThem = await runConflictCheck({ business, terms: [{ name: "Acme Holdings", side: "ours" }] });
    expect(forThem.status).toBe("clear");
    expect(forThem.cleared).toBe(true);
    expect(forThem.hits[0]).toMatchObject({ kind: "related", source: "client" });
  });

  it("finds someone who was on the other side of an old matter, by ID number even with a different name", async () => {
    const { business, advocate, client } = await setup();
    const bank = await client("Imara Bank");
    const first = await runConflictCheck({ business, terms: [{ name: "Imara Bank", side: "ours" }, { name: "Peter Otieno Ouma", side: "opposing", idNumber: "22334455" }] });
    await openMatter({ business, userId: advocate.id, body: baseMatter(bank, advocate, first, {
      parties: [{ name: "Peter Otieno Ouma", side: "opposing", role: "defendant", idNumber: "22334455" }],
    }) });
    await closeMatter({ business, id: (await LegalMatter.findOne({ business }))._id, userId: advocate.id });

    // Now Peter wants us to act for him, under a shorter name.
    const check = await runConflictCheck({ business, terms: [{ name: "P. Ouma", side: "ours", idNumber: "22334455" }] });
    expect(check.status).toBe("conflict");
    expect(check.hits[0]).toMatchObject({ kind: "conflict", source: "party" });
    expect(check.hits[0].reasons).toContain("ID number");
    expect(check.hits[0].detail).toMatch(/closed/);
  });

  it("an override needs a reason and the result keeps who cleared it", async () => {
    const { business, advocate, client } = await setup();
    await client("Acme Holdings Limited");
    const check = await runConflictCheck({ business, terms: [{ name: "Acme Holdings", side: "opposing" }] });
    await expect(overrideConflictCheck({ business, id: check._id, reason: "ok", userId: advocate.id })).rejects.toThrow(/10 characters/);
    const cleared = await overrideConflictCheck({ business, id: check._id, reason: "Client consented in writing on 7 Dec", userId: advocate.id });
    expect(cleared.cleared).toBe(true);
    expect(cleared.status).toBe("conflict"); // the finding stays on record
    expect(String(cleared.override.by)).toBe(advocate.id);
  });
});

describe("opening matters", () => {
  it("won't open without a cleared check that covers the client and every party", async () => {
    const { business, advocate, client } = await setup();
    const c = await client("Grace Achieng");
    await expect(openMatter({ business, userId: advocate.id, body: baseMatter(c, advocate, { _id: null }) })).rejects.toThrow(/conflict check/);

    const partial = await runConflictCheck({ business, terms: [{ name: "Grace Achieng", side: "ours" }] });
    await expect(openMatter({ business, userId: advocate.id, body: baseMatter(c, advocate, partial, {
      parties: [{ name: "Nairobi City County", side: "opposing", role: "respondent" }],
    }) })).rejects.toThrow(/Nairobi City County/);

    // nothing claimed by the failed attempt
    expect((await LegalConflictCheck.findById(partial._id)).matter).toBeNull();
  });

  it("opens with the first stage, the next number, and uses the check exactly once", async () => {
    const { business, advocate, client } = await setup();
    await updateLegalSettings(business, { matterNumbering: { prefix: "WCA", format: "{PREFIX}/{AREA}/{YYYY}/{SEQ}", seqDigits: 3 } });
    const c = await client("Grace Achieng");
    const check = await runConflictCheck({ business, terms: [{ name: "Grace Achieng", side: "ours" }, { name: "Nairobi City County", side: "opposing" }] });
    const body = baseMatter(c, advocate, check, { parties: [{ name: "Nairobi City County", side: "opposing", role: "respondent" }], openedAt: "2026-12-07" });

    const matter = await openMatter({ business, userId: advocate.id, body });
    expect(matter.matterNumber).toBe("WCA/LIT/2026/001");
    expect(matter.stage).toBe("Instructions");
    expect(matter.nameTokens).toEqual(expect.arrayContaining(["grace", "achieng", "nairobi", "city", "county"]));
    await expect(openMatter({ business, userId: advocate.id, body })).rejects.toThrow(/already used/);

    const check2 = await runConflictCheck({ business, terms: [{ name: "Grace Achieng", side: "ours" }] });
    const second = await openMatter({ business, userId: advocate.id, body: baseMatter(c, advocate, check2, { openedAt: "2026-12-08", practiceArea: "CONV", matterType: "sale-purchase" }) });
    expect(second.matterNumber).toBe("WCA/CONV/2026/002");
  });

  it("rejects a matter type from another area, an unknown stage, and an advocate from another company", async () => {
    const { business, advocate, client } = await setup();
    const outsider = await createTestUser({ company: await createTestCompany() });
    const c = await client("Grace Achieng");
    const check = await runConflictCheck({ business, terms: [{ name: "Grace Achieng", side: "ours" }] });
    await expect(openMatter({ business, userId: advocate.id, body: baseMatter(c, advocate, check, { matterType: "sale-purchase" }) })).rejects.toThrow(/different practice area/);
    await expect(openMatter({ business, userId: advocate.id, body: baseMatter(c, advocate, check, { stage: "Coffee" }) })).rejects.toThrow(/not a stage/);
    await expect(openMatter({ business, userId: advocate.id, body: baseMatter(c, advocate, check, { responsibleAdvocate: outsider.id }) })).rejects.toThrow(/in this company/);
  });

  it("adding a new party later needs its own conflict check; renaming nothing does not", async () => {
    const { business, advocate, client } = await setup();
    const c = await client("Grace Achieng");
    const check = await runConflictCheck({ business, terms: [{ name: "Grace Achieng", side: "ours" }, { name: "Nairobi City County", side: "opposing" }] });
    const matter = await openMatter({ business, userId: advocate.id, body: baseMatter(c, advocate, check, {
      parties: [{ name: "Nairobi City County", side: "opposing", role: "respondent" }],
    }) });

    const withNew = [...matter.parties.map((p) => p.toObject()), { name: "Attorney General", side: "opposing", role: "interested_party" }];
    await expect(updateMatter({ business, id: matter._id, userId: advocate.id, body: { parties: withNew } })).rejects.toThrow(/conflict check/);

    const agCheck = await runConflictCheck({ business, terms: [{ name: "Attorney General", side: "opposing" }], excludeMatter: matter._id });
    const updated = await updateMatter({ business, id: matter._id, userId: advocate.id, body: { parties: withNew, conflictCheck: agCheck._id } });
    expect(updated.parties).toHaveLength(2);
    expect(updated.conflictChecks).toHaveLength(2);

    // Editing an existing party's details needs no new check
    const edited = updated.parties.map((p) => ({ ...p.toObject(), phone: "0700000001" }));
    await expect(updateMatter({ business, id: matter._id, userId: advocate.id, body: { parties: edited } })).resolves.toBeTruthy();
  });

  it("closes, blocks edits while closed, reopens; and lists by client name or party", async () => {
    const { business, advocate, client } = await setup();
    const c = await client("Grace Achieng");
    const check = await runConflictCheck({ business, terms: [{ name: "Grace Achieng", side: "ours" }, { name: "Nairobi City County", side: "opposing" }] });
    const matter = await openMatter({ business, userId: advocate.id, body: baseMatter(c, advocate, check, {
      parties: [{ name: "Nairobi City County", side: "opposing", role: "respondent" }],
    }) });

    expect((await listMatters({ business, query: { search: "achieng" } })).total).toBe(1);
    expect((await listMatters({ business, query: { search: "city county" } })).total).toBe(1);

    await closeMatter({ business, id: matter._id, userId: advocate.id, notes: "Settled" });
    expect((await listMatters({ business, query: {} })).total).toBe(0);
    expect((await listMatters({ business, query: { status: "closed" } })).total).toBe(1);
    await expect(updateMatter({ business, id: matter._id, userId: advocate.id, body: { title: "x" } })).rejects.toThrow(/Reopen/);
    const reopened = await reopenMatter({ business, id: matter._id, userId: advocate.id });
    expect(reopened.status).toBe("open");
  });
});

// Milik Legal foundations: module switch, permissions and the settings service.
import { describe, it, expect } from "vitest";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import { callController } from "../../../test/callController.js";
import { routeHandler } from "../../../test/routeHandler.js";
import { normalizeCompanyModules } from "../../../utils/companyModules.js";
import { hasCompanyActionPermission } from "../../../utils/permissionControl.js";
import LegalSettings from "../models/LegalSettings.js";
import settingsRouter from "../routes/settings.js";
import {
  DEFAULT_MATTER_TYPES,
  DEFAULT_PRACTICE_AREAS,
  formatMatterNumber,
  getLegalSettings,
  updateLegalSettings,
} from "../services/legalSettingsService.js";

const legalCompany = () => createTestCompany({ modules: { legal: true, clients: true } });

describe("legal module switch", () => {
  it("switching Legal on also switches Contract Management on", () => {
    expect(normalizeCompanyModules({ legal: true, clients: false })).toMatchObject({ legal: true, clients: true });
    expect(normalizeCompanyModules({ clients: true })).toMatchObject({ legal: false, clients: true });
  });
});

describe("legal permissions", () => {
  const member = async (company, level, permissions = {}) => ({
    ...(await createTestUser({ company, adminAccess: false })),
    companyAssignments: [{ company: String(company._id), moduleAccess: { legal: level }, permissions }],
  });
  const allowed = (user, company, resource, action) =>
    hasCompanyActionPermission({ user, company, moduleKey: "legal", resource, action });

  it("denies everything when the company does not have Legal", async () => {
    const company = await createTestCompany({ modules: { clients: true } });
    const user = await member(company, "Full access");
    expect(allowed(user, company, "legalSettings", "view")).toBe(false);
  });

  it("View only reads but cannot manage settings or pay out client money", async () => {
    const company = await legalCompany();
    const user = await member(company, "View only");
    expect(allowed(user, company, "legalSettings", "view")).toBe(true);
    expect(allowed(user, company, "legalSettings", "manage")).toBe(false);
    expect(allowed(user, company, "legalTrust", "payout")).toBe(false);
  });

  it("an explicit denial beats Full access, and a process grant never unlocks a trust payout", async () => {
    const company = await legalCompany();
    const denied = await member(company, "Full access", { legalTrust: { payout: false } });
    expect(allowed(denied, company, "legalTrust", "payout")).toBe(false);
    const processOnly = await member(company, "View only", { legalTrust: { process: true } });
    expect(allowed(processOnly, company, "legalTrust", "payout")).toBe(false);
  });
});

describe("matter numbers", () => {
  it("fills the tokens and pads the sequence", () => {
    expect(formatMatterNumber({ format: "{PREFIX}/{AREA}/{YYYY}/{SEQ}", prefix: "ABC", area: "LIT", date: new Date("2026-12-07"), seq: 42, seqDigits: 4 }))
      .toBe("ABC/LIT/2026/0042");
    expect(formatMatterNumber({ format: "{AREA}-{YY}-{SEQ}", area: "CONV", date: new Date("2027-01-02"), seq: 7, seqDigits: 3 }))
      .toBe("CONV-27-007");
  });

  it("leaves no doubled or dangling separators when a token is blank", () => {
    expect(formatMatterNumber({ format: "{PREFIX}/{AREA}/{SEQ}", prefix: "", area: "LIT", seq: 1, seqDigits: 2 })).toBe("LIT/01");
  });
});

describe("legal settings", () => {
  it("creates the defaults once, even on simultaneous first reads", async () => {
    const company = await legalCompany();
    const [a, b] = await Promise.all([getLegalSettings(company._id), getLegalSettings(company._id)]);
    expect(String(a._id)).toBe(String(b._id));
    expect(await LegalSettings.countDocuments({ business: company._id })).toBe(1);
    expect(a.practiceAreas.map((p) => p.code)).toEqual(DEFAULT_PRACTICE_AREAS.map((p) => p.code));
    expect(a.matterTypes).toHaveLength(DEFAULT_MATTER_TYPES.length);
    expect(a.time.billingUnitMinutes).toBe(6);
    expect(a.feeNotes).toMatchObject({ approvalRequired: true, etimsTiming: "on_fee_note", interestRatePercent: 14, interestGraceDays: 30 });
  });

  it("changes only the section sent", async () => {
    const company = await legalCompany();
    await updateLegalSettings(company._id, { time: { billingUnitMinutes: 10 } });
    const saved = await updateLegalSettings(company._id, { feeNotes: { etimsTiming: "on_payment" } });
    expect(saved.time.billingUnitMinutes).toBe(10);
    expect(saved.feeNotes.etimsTiming).toBe("on_payment");
    expect(saved.feeNotes.approvalRequired).toBe(true);
    expect(saved.matterTypes).toHaveLength(DEFAULT_MATTER_TYPES.length);
  });

  it("rejects a matter number format without {SEQ} or with an unknown token", async () => {
    const company = await legalCompany();
    await expect(updateLegalSettings(company._id, { matterNumbering: { format: "{PREFIX}/{YYYY}" } })).rejects.toThrow(/\{SEQ\}/);
    await expect(updateLegalSettings(company._id, { matterNumbering: { format: "{PREFIX}/{CLIENT}/{SEQ}" } })).rejects.toThrow(/Unknown/);
    await expect(updateLegalSettings(company._id, { matterNumbering: { prefix: "", format: "{PREFIX}/{SEQ}" } })).rejects.toThrow(/prefix/);
  });

  it("won't drop a practice area that matter types still use", async () => {
    const company = await legalCompany();
    const withoutLitigation = DEFAULT_PRACTICE_AREAS.filter((a) => a.code !== "LIT");
    await expect(updateLegalSettings(company._id, { practiceAreas: withoutLitigation })).rejects.toThrow(/LIT/);
  });

  it("rejects duplicate codes, and keeps stage lists clean", async () => {
    const company = await legalCompany();
    await expect(updateLegalSettings(company._id, { practiceAreas: [{ code: "LIT", name: "A" }, { code: "lit", name: "B" }] })).rejects.toThrow(/twice/);
    const saved = await updateLegalSettings(company._id, {
      matterTypes: [{ name: "Judicial Review", practiceArea: "LIT", stages: ["Leave", " Leave ", "", "Hearing"] }],
    });
    expect(saved.matterTypes).toEqual([{ key: "judicial-review", name: "Judicial Review", practiceArea: "LIT", stages: ["Leave", "Hearing"], active: true }]);
  });

  it("only accepts advocate rates for people in this company", async () => {
    const company = await legalCompany();
    const other = await createTestCompany();
    const insider = await createTestUser({ company });
    const outsider = await createTestUser({ company: other });
    const saved = await updateLegalSettings(company._id, { time: { userRates: [{ user: insider.id, rate: 15000 }] } });
    expect(saved.time.userRates.map((r) => [String(r.user), r.rate])).toEqual([[insider.id, 15000]]);
    await expect(updateLegalSettings(company._id, { time: { userRates: [{ user: outsider.id, rate: 1 }] } })).rejects.toThrow(/outside/);
  });

  it("validates reminder times and sorts limitation warnings", async () => {
    const company = await legalCompany();
    await expect(updateLegalSettings(company._id, { reminders: { dailyDigestTime: "25:00" } })).rejects.toThrow(/06:00/);
    const saved = await updateLegalSettings(company._id, { reminders: { limitationWarningDays: [7, 60, 7, 14] } });
    expect(saved.reminders.limitationWarningDays).toEqual([60, 14, 7]);
  });

  it("GET returns the settings with a matter number preview", async () => {
    const company = await legalCompany();
    const user = await createTestUser({ company });
    const { payload } = await callController(routeHandler(settingsRouter, "get", "/"), { user });
    expect(payload.success).toBe(true);
    expect(payload.data.numberPreview).toMatch(/^MAT\/LIT\/\d{4}\/0001$/);
  });
});

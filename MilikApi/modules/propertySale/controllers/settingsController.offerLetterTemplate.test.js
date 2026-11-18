// Offer Letter Template settings: a company can customize the ONE continuous document template printed
// as every Offer Letter (Step 3's "standard company template" requirement). Empty/untouched must behave
// exactly like no template at all — the frontend falls back to the built-in wording in that case. A
// non-empty template must keep the {chargesTable} marker so the itemized charges still print.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import { getSettings, updateOfferLetterTemplate } from "./settingsController.js";

const setup = async () => {
  const company = await createTestCompany();
  const user = await createTestUser({ company });
  const call = (fn, opts = {}) => callController(fn, { user, ...opts });
  return { call };
};

describe("Offer Letter Template settings", () => {
  it("defaults to an empty body for a company that never touches it", async () => {
    const { call } = await setup();
    const { payload } = await call(getSettings);
    expect(payload.settings.offerLetterTemplate).toMatchObject({ body: "" });
  });

  it("saves a custom body and trims/caps it", async () => {
    const { call } = await setup();
    const longBody = `Dear {buyerName}, welcome. {chargesTable} ${"x".repeat(8000)}`;
    const res = await call(updateOfferLetterTemplate, { body: { body: `  ${longBody}  ` } });
    expect(res.payload.settings.offerLetterTemplate.body.length).toBe(8000);
    expect(res.payload.settings.offerLetterTemplate.body.startsWith("Dear {buyerName}, welcome. {chargesTable}")).toBe(true);

    const { payload } = await call(getSettings);
    expect(payload.settings.offerLetterTemplate.body.length).toBe(8000);
  });

  it("rejects a non-empty template missing the {chargesTable} placeholder", async () => {
    const { call } = await setup();
    await expect(
      call(updateOfferLetterTemplate, { body: { body: "Dear {buyerName}, here is your offer." } })
    ).rejects.toThrow(/\{chargesTable\}/);
  });

  it("resets to the built-in wording by saving an empty body", async () => {
    const { call } = await setup();
    await call(updateOfferLetterTemplate, { body: { body: "Dear {buyerName}. {chargesTable}" } });
    const res = await call(updateOfferLetterTemplate, { body: { body: "" } });
    expect(res.payload.settings.offerLetterTemplate).toMatchObject({ body: "" });
  });
});
